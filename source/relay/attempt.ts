import { randomUUID } from "node:crypto";
import { z } from "zod";
import { JobError } from "@counterfact-labs/analysis-core/errors";
import { StructuredOutputError } from "@counterfact-labs/analysis-core/llm/structured-output-error";
import type { StructuredCall, UsageSink } from "@counterfact-labs/analysis-core/llm/types";
import type { JobSettings } from "@counterfact-labs/analysis-core/settings";
import { relayAnswer, relayRequest, relayUsage, type CallAuthorization, type ProviderUsage, type RelayAnswer, type RelayRequest, type RelayUsage } from "../contract/messages";
import type { HandleOptions } from "./handle";
import type { UsageReport } from "./reservations";
import { ProviderCallError } from "../adapters/anthropic";
import { cleanHeadlineAnswer } from "@counterfact-labs/analysis-core/analysis/headlines/answer";
import type { HeadlineEvidence } from "@counterfact-labs/analysis-core/analysis/headlines/types";
import { createInstructionText } from "@counterfact-labs/analysis-core/requests/instruction-text";
import { createRequestTools } from "@counterfact-labs/analysis-core/requests/tools";
import { buildAnalysisCall } from "@counterfact-labs/analysis-core/requests/registry";
import type { RequestRegistry } from "@counterfact-labs/analysis-core/llm/build-request";
import { modelAnswerSchema } from "./model-answer";

/** The loader renders descriptions through the registry; the engine cannot supply provider text or tools. */
export function renderModelRequest(request: unknown, registry: RequestRegistry): StructuredCall<unknown> {
  // Validate here too because callers can render without going through the relay handler.
  try { return buildAnalysisCall(relayRequest.parse(request), registry); }
  catch { throw new Error("Invalid model request"); }
}

export function failureOutcome(error: unknown): ProviderUsage["outcome"] {
  if (error instanceof StructuredOutputError || error instanceof z.ZodError) return "schema_refusal";
  if (error instanceof JobError && error.retryable) return "retryable_failure";
  return "terminal_provider_failure";
}

/** One invocation is one authorized provider attempt, with no retry layer beneath it. */
export async function runAttempt(request: RelayRequest, call: StructuredCall<unknown>, authorization: CallAuthorization,
  settings: JobSettings, options: HandleOptions, now: () => number, timingNow: () => number = now,
  beforeSend?: () => void, onDispatch?: () => Promise<never>, signal?: AbortSignal,
): Promise<{ answer: RelayAnswer; report: UsageReport }> {
  // Deadlines use now; reported intervals use the attempt's captured timingNow anchor.
  const relayStarted = timingNow();
  let providerStarted = relayStarted, providerEnded = relayStarted;
  let counts: RelayUsage | undefined, invalid = false, estimated = false;
  const onUsage: UsageSink = event => {
    const parsed = relayUsage.safeParse({ inputTokens: event.inputTokens, outputTokens: event.outputTokens,
      cacheReadTokens: event.cacheReadTokens, cacheWriteTokens: event.cacheWriteTokens,
      ...(event.cacheWrite5mTokens == null ? {} : { cacheWrite5mTokens: event.cacheWrite5mTokens }),
      ...(event.cacheWrite1hTokens == null ? {} : { cacheWrite1hTokens: event.cacheWrite1hTokens }) });
    // More than one event would hide an unauthorized retry or double-charge a single attempt.
    if (!parsed.success || counts) { invalid = true; return; }
    counts = parsed.data;
    estimated = event.estimated === true;
  };
  let outcome: ProviderUsage["outcome"] = "success", answer: RelayAnswer = { ok: false, nonce: request.nonce, code: "model_failed" };
  let started = false, knownUnpaid = false, declined = false;
  let dispatchFailure: { error: unknown } | undefined;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  let interrupted: (() => void) | undefined;
  const timer = setTimeout(() => controller.abort(), Math.max(1, Date.parse(authorization.deadline) - now()));
  timer.unref();
  try {
    const model = options.createModel(onUsage, settings, onDispatch && (async () => {
      try { return await onDispatch(); }
      catch (error) { dispatchFailure = { error }; throw error; }
    }));
    if (signal?.aborted || now() >= Date.parse(authorization.deadline)) throw new Error();
    beforeSend?.();
    started = true;
    providerStarted = timingNow();
    let raw: unknown;
    try {
      // A provider that ignores abort must not retain a paid attempt or its admission slot.
      raw = await Promise.race([model.structured({ ...call, signal: controller.signal }), new Promise<never>((_resolve, reject) => {
        interrupted = () => reject(new JobError("llm", "The authorized model deadline expired."));
        controller.signal.addEventListener("abort", interrupted, { once: true });
        if (controller.signal.aborted) interrupted();
      })]);
    }
    finally { providerEnded = timingNow(); }
    if (controller.signal.aborted || now() >= Date.parse(authorization.deadline)) {
      controller.abort();
      throw new JobError("llm", "The authorized model deadline expired.");
    }
    const validated = call.schema.parse(raw);
    const checked = options.checkLeak(validated, options.registry, call.schema);
    if (!checked.ok) { outcome = checked.reason === "schema_refusal" ? "schema_refusal" : "leak_refusal"; }
    else {
      const providerAnswer = call.schema.parse(checked.answer);
      if (checked.redacted) { outcome = "leak_refusal"; }
      else {
        let final: ReturnType<HandleOptions["checkLeak"]> = checked;
        if (request.template === "finding-headlines") {
          const text = createInstructionText({ templates: options.registry.includes ?? {}, descriptions: options.registry.descriptions ?? {} });
          // The internal report carries finalized wording and reasons, outside the provider schema.
          const composed = cleanHeadlineAnswer(providerAnswer, request.inputs.data.evidence as HeadlineEvidence[], createRequestTools(text).headlineFallbackQuestion());
          // Composition adds trusted fallback and evidence text, so it has its own final boundary.
          const schema = modelAnswerSchema(request, call.schema);
          final = options.checkLeak(composed, options.registry, schema);
          if (final.ok && !final.redacted) schema.parse(final.answer);
        }
        if (!final.ok) outcome = final.reason === "schema_refusal" ? "schema_refusal" : "leak_refusal";
        else if (final.redacted) outcome = "leak_refusal";
        // Missing usage is handled below as unknown spend, not an invalid model answer.
        else if (counts) answer = relayAnswer.parse({ ok: true, nonce: request.nonce, answer: final.answer, usage: counts, redacted: false });
      }
    }
  } catch (error) {
    // The closed dispatch barrier leaves usage unknown for the existing recovery owner.
    if (dispatchFailure) throw dispatchFailure.error;
    outcome = failureOutcome(error);
    declined = error instanceof JobError && error.code === "model_declined";
    knownUnpaid = error instanceof ProviderCallError && error.payment === "unpaid";
  }
  finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    if (interrupted) controller.signal.removeEventListener("abort", interrupted);
  }
  const limits = authorization.countLimits;
  if (counts && (counts.inputTokens + counts.cacheReadTokens + counts.cacheWriteTokens > limits.maxInputTokens ||
    counts.outputTokens > limits.maxOutputTokens || (counts.cacheWrite5mTokens ?? 0) + (counts.cacheWrite1hTokens ?? 0) > counts.cacheWriteTokens)) invalid = true;
  let usage: ProviderUsage;
  const failureCode = declined ? "model_declined" : outcome === "schema_refusal" ? "model_answer_invalid" : outcome === "leak_refusal" ? "leak_refused" : "model_failed";
  if (started && (!counts && !knownUnpaid || invalid || estimated)) {
    // The server retains the attempt's worst-case spend. Its fixture requires zero counts on estimates.
    usage = { kind: "estimated", outcome: "unknown", inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    answer = { ok: false, nonce: request.nonce, code: failureCode };
  } else {
    usage = { ...(counts ?? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }),
      kind: started && !knownUnpaid ? "actual" : "unpaid", outcome };
    if (outcome !== "success") answer = { ok: false, nonce: request.nonce, code: failureCode };
  }
  return { answer, report: { action: "usage", actionId: randomUUID(), reservationId: request.reservationId,
    reservationToken: request.reservationToken, callId: request.callId, attemptId: authorization.attemptId, usage,
    // Overlapping intervals are intentional: billing merges their union. Confirmation waits never enter it.
    timing: [{ kind: "relay", startedAt: relayStarted, endedAt: timingNow() },
      ...(started ? [{ kind: "provider" as const, startedAt: providerStarted, endedAt: providerEnded }] : [])] } };
}
