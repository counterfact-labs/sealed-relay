import { CallRefusalError } from "@counterfact-labs/analysis-core/contracts/call-refusal";
import { isPublicModelError } from "@counterfact-labs/analysis-core/contracts/model-errors";
import { analysisCallFailureCode, analysisFailure } from "@counterfact-labs/analysis-core/contracts/relay-analysis";
import type { GatekeeperClient } from "./client";
import { randomUUID } from "node:crypto";
import type { RelayUsage } from "../contract/messages";
import { unredactedAnswer } from "../contract/public-report";

import type { ModelExecutor } from "@counterfact-labs/analysis-core/llm/execution";
import { executionRequest, type ExecutionRequest } from "@counterfact-labs/analysis-core/contracts/execution-request";
import { createModelCallIdentities } from "@counterfact-labs/analysis-core/contracts/model-call-identity";
import { allowsLocalAnswerRetry } from "@counterfact-labs/analysis-core/contracts/requests";
export type { ModelExecutor, ModelRequest, ExecutionOptions } from "@counterfact-labs/analysis-core/llm/execution";

export type RelayModelOptions = {
  client: Pick<GatekeeperClient, "call">;
  bundleVersion: string;
  reservationId: string;
  reservationToken: string;
  signal?: AbortSignal;
  onUsage?: (usage: RelayUsage & { template: string; model: string }) => void;
  /** @internal Inject deterministic host IDs in tests. */
  mintId?: () => string;
};

export class ModelConfigurationError extends Error {
  override name = "ModelConfigurationError";
}

type LocalAttempt = { callId: string; retry: number; succeeded: boolean };

function needsNewLocalCall(previous: LocalAttempt | undefined, request: ExecutionRequest, retry: number): boolean {
  // A returned answer closes the paid relay call; only an allowed later attempt needs a new ID.
  return !previous || (previous.succeeded && retry > previous.retry && allowsLocalAnswerRetry(request, retry));
}

export function relayModel(options: RelayModelOptions): ModelExecutor {
  const { client, bundleVersion, reservationId, reservationToken, onUsage } = options;
  if (!bundleVersion.trim() || !reservationId.trim() || !reservationToken?.trim() || reservationToken.length > 256) throw new ModelConfigurationError("Invalid relay configuration");
  const mintId = options.mintId ?? randomUUID;
  const identities = createModelCallIdentities({ mintId });
  const localAttempts = new Map<string, LocalAttempt>();
  function view(retry: number): ModelExecutor { return {
    settleStartedOnError: true,
    withRetry: view,
    async execute(request, execution = {}) {
      options.signal?.throwIfAborted();
      execution.signal?.throwIfAborted();
      let snapshot: ExecutionRequest;
      let inputBytes: number;
      try {
        // Match JSON transport semantics, including omitted optional data fields.
        snapshot = executionRequest.parse(JSON.parse(JSON.stringify(request)));
        inputBytes = Buffer.byteLength(JSON.stringify(snapshot.inputs));
      } catch {
        throw new Error("Invalid relay request data");
      }
      execution.onSend?.(inputBytes);
      const identity = identities.resolve({ snapshot, originalKey: request, retry });
      execution.onCallIdentity?.(identity, retry);
      let localAttempt: LocalAttempt | undefined;
      if (allowsLocalAnswerRetry(snapshot, 1)) {
        const previous = localAttempts.get(identity);
        localAttempt = needsNewLocalCall(previous, snapshot, retry)
          ? { callId: previous ? mintId() : identity, retry, succeeded: false } : previous!;
        localAttempt.retry = Math.max(localAttempt.retry, retry);
        localAttempts.set(identity, localAttempt);
      }
      let reply;
      try {
        const signals = [options.signal, execution.signal].filter((signal): signal is AbortSignal => !!signal);
        reply = await client.call({ ...snapshot, bundleVersion, reservationId, reservationToken, callId: localAttempt?.callId ?? identity },
          { signal: signals.length ? AbortSignal.any(signals) : undefined });
      } catch (error) {
        if (isPublicModelError(error)) throw error;
        throw new Error("Relay request could not finish");
      }
      if (!reply.ok) {
        if (reply.code === "reservation" && reply.refusalReason === "budget") throw new CallRefusalError("budget");
        const error = analysisFailure(analysisCallFailureCode(reply.code));
        if (isPublicModelError(error)) throw error;
        throw new Error(`Relay refused the request: ${reply.code}`);
      }
      try {
        onUsage?.({ ...reply.usage, template: snapshot.template, model: snapshot.model });
      } catch {
        // A failed counter must not discard an answer or expose the sink's error text.
      }
      const answer = unredactedAnswer(reply);
      if (localAttempt) localAttempt.succeeded = true;
      return answer;
    },
  }; }
  return view(0);
}
