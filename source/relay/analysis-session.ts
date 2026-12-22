import { randomUUID } from "node:crypto";
import type { RelayPlan } from "../contract/console";
import { analysisFailure, analysisFailureCode, analysisClientFailureCode, analysisReaderContinuation, type AnalysisAdvanceV2, type AnalysisIdentity, type AnalysisFailureCode,
  type AnalysisResponse, type AnalysisSession, type AnalysisStartV2 } from "@counterfact-labs/analysis-core/contracts/relay-analysis";
import type { ConfinedSession } from "@counterfact-labs/analysis-core/contracts/engine-process";
import type { AnalysisHostPorts, AnalysisSessionBinding, AnalysisSessionDependencies } from "./production-runtime-types";

type Response = AnalysisResponse<RelayPlan>;
type Wait = { expected: Partial<AnalysisAdvanceV2> | undefined; resumePaid?: (input: unknown) => void;
  done: ReturnType<typeof Promise.withResolvers<AnalysisAdvanceV2>> };

/** Share replay claims across sockets, without adding a second engine or connection quota. */
export function createAnalysisSessionFactory(dependencies: AnalysisSessionDependencies) {
  const analyses = new Map<string, number>(), reservations = new Map<string, number>();
  function claim(owners: Map<string, number>, id: string, binding: AnalysisSessionBinding) {
    for (const [key, expiry] of owners) if (expiry <= binding.lifetime.now()) owners.delete(key);
    if (owners.has(id)) throw analysisFailure("bad_request");
    owners.set(id, binding.lifetime.expiresMs);
  }
  return (binding: AnalysisSessionBinding): AnalysisSession<RelayPlan> => {
    const { schemas } = dependencies;
    const abort = new AbortController();
    let started = false, finished = false, busy = false;
    let identity: AnalysisIdentity | undefined;
    let reservation: ReturnType<AnalysisHostPorts["reservation"]> | undefined;
    let child: Promise<ConfinedSession> | undefined, cleanup: Promise<void> | undefined;
    let reconciliation: Promise<void> | undefined;
    let output: ReturnType<typeof Promise.withResolvers<Response>> | undefined;
    let waiting: Wait | undefined;
    let sequence = 0;
    let clientSettings: AnalysisStartV2["settings"] = {};

    function current() {
      abort.signal.throwIfAborted();
      if (finished) throw analysisFailure("cancelled");
      binding.valid();
    }
    function dispose(cancel: boolean) {
      cleanup ??= (async () => {
        const engine = await child;
        if (!engine) return;
        if (cancel) {
          // Closing must still kill/reap if a cooperative cancel stalls or refuses.
          const cancelling = Promise.resolve().then(() => engine.cancel());
          void cancelling.catch(() => {});
        }
        await engine.close();
      })();
      void cleanup.catch(() => {});
      return cleanup;
    }
    function stop(code: AnalysisFailureCode) {
      if (!abort.signal.aborted) abort.abort(analysisFailure(code));
      finished = true;
      waiting?.done.reject(abort.signal.reason);
      waiting = undefined;
      reservation = undefined;
      if (output && identity) output.resolve(schemas.refused.parse({ ...identity, type: "refused", code: analysisClientFailureCode(code, clientSettings) }));
      output = undefined;
      reconciliation ??= binding.delivery.abandon();
      void reconciliation.catch(() => {});
      void dispose(true);
    }
    function nextOutput() {
      output = Promise.withResolvers<Response>();
      return output.promise;
    }
    async function publish(response: unknown, expected?: Partial<AnalysisAdvanceV2>, resumePaid?: (input: unknown) => void) {
      current();
      if (!output || waiting || finished) throw analysisFailure("bad_request");
      const parsed = schemas.response.parse(response);
      const done = Promise.withResolvers<AnalysisAdvanceV2>();
      // Cancellation may arrive before the coroutine resumes after publishing its frame.
      void done.promise.catch(() => {});
      waiting = { expected, resumePaid, done };
      output.resolve(parsed);
      output = undefined;
      return done.promise;
    }
    async function terminal(response: unknown) {
      current();
      const parsed = schemas.response.parse(response);
      await dispose(false);
      current();
      finished = true;
      if (!output || waiting) throw analysisFailure("bad_request");
      output.resolve(parsed);
      output = undefined;
    }
    const exchange: AnalysisHostPorts["exchange"] = async (...[response, resumePaid]) => {
      try {
        current();
        if ((response.type === "sealed_delivery" || response.type === "call_failed") && !reservation) throw analysisFailure("reservation");
        const paid = response.type === "sealed_delivery" || response.type === "call_failed";
        const frame = schemas.response.parse(paid ? response : { ...identity, sequence, ...response });
        if (!identity || !dependencies.sameIdentity(identity, frame) || !("sequence" in frame) || frame.sequence !== sequence) throw analysisFailure("bad_request");
        let expected: Partial<AnalysisAdvanceV2> | undefined;
        if (frame.type === "need_files" || frame.type === "need_listing") expected = analysisReaderContinuation(frame);
        else if (frame.type === "sealed_delivery" || frame.type === "call_failed") {
          if (!resumePaid) throw analysisFailure("bad_request");
        } else throw analysisFailure("bad_request");
        if (expected && binding.delivery.hasPending()) throw analysisFailure("bad_request");
        const message = await publish(frame, expected, resumePaid);
        current();
        sequence = message.sequence;
        return message;
      } catch (error) {
        stop("bad_request");
        throw error;
      }
    };
    async function stream(kind: "plan" | "result", value: unknown) {
      const frames = dependencies.splitBoundedBytes(Buffer.from(JSON.stringify(value)), randomUUID(), dependencies.chunkLimits[kind]);
      if (!frames.length) throw analysisFailure("unavailable");
      for (const [index, chunk] of frames.entries()) {
        const frame = { ...chunk, ...identity, type: `${kind}_chunk`, stream: kind, sequence };
        if (index < frames.length - 1) {
          const message = await publish(frame, { type: "next", stream: kind, chunk: index + 1, sequence: sequence + 1 });
          current();
          sequence = message.sequence;
        } else if (kind === "plan") {
          const message = await publish(frame, { type: "reservation", sequence: sequence + 1 });
          current();
          if (message.type !== "reservation") throw analysisFailure("bad_request");
          claim(reservations, message.reservationId, binding);
          reservation = Object.freeze({ reservationId: message.reservationId, reservationToken: message.reservationToken });
          sequence = message.sequence;
        } else await terminal(frame);
      }
    }
    async function run(start: AnalysisStartV2) {
      const fixing = "operation" in start;
      const costCurve = "costCurve" in start ? start.costCurve : undefined;
      try {
        current();
        const costCurveLifetime = costCurve ? { now: () => performance.now(), startedAt: performance.now() } : undefined;
        child = dependencies.open({ ...binding, ...(costCurveLifetime ? { costCurveLifetime } : {}), start, signal: abort.signal, exchange, envelope() {
          current();
          if (!identity) throw analysisFailure("bad_request");
          return Object.freeze({ ...identity, sequence });
        }, reservation() {
          current();
          if (!reservation) throw analysisFailure("reservation");
          return reservation;
        } });
        const engine = await child;
        current();
        const preparation = { settings: start.settings, context: start.context, manifest: start.manifest,
          ...(costCurve ? { costCurve } : {}) };
        const prepared = await engine.prepare(fixing
          ? { ...preparation, operation: start.operation, projectId: start.projectId, findings: start.findings } : preparation);
        current();
        if (prepared.kind !== "ready") {
          const outcome = schemas.preparationOutcome.parse(prepared);
          const { kind, ...body } = outcome;
          await terminal({ ...identity, type: kind, ...body });
          return;
        }
        if (!fixing || prepared.calls.length) {
          const ready = schemas.ready.parse({ kind: "ready", plan: dependencies.plan(prepared.calls),
            finalFiles: prepared.finalFiles, analysisSize: prepared.analysisSize,
            ...(prepared.proposalOmissions ? { proposalOmissions: prepared.proposalOmissions } : {}) });
          await stream("plan", ready);
        }
        current();
        const report = await engine.run({ findingsOnly: start.findingsOnly ?? false });
        current();
        const result = fixing
          ? schemas.checkFixFinalResult.parse({ ...identity, type: "result", finalFiles: prepared.finalFiles.map(file => file.source), ...report })
          : costCurve
            ? schemas.costFinalResult.parse({ ...identity, type: "result", finalFiles: prepared.finalFiles, costCurve: report })
            : schemas.finalResult.parse({ ...identity, type: "result", finalFiles: prepared.finalFiles, report });
        // The result is already public; the session does not project or rewrite it.
        await stream("result", result);
      } catch (error) {
        const code = analysisFailureCode.safeParse(error && typeof error === "object" && "code" in error ? error.code : undefined);
        stop(code.success ? code.data : "unavailable");
      }
    }
    async function request(operation: () => void) {
      if (busy || finished) { stop("bad_request"); throw analysisFailure("bad_request"); }
      busy = true;
      try {
        current();
        const result = nextOutput();
        operation();
        return await result;
      } catch {
        stop("bad_request");
        throw analysisFailure("bad_request");
      } finally { busy = false; }
    }
    return {
      start(input) {
        return request(() => {
          if (started) throw analysisFailure("bad_request");
          started = true;
          dependencies.admit();
          const start = schemas.start.parse(input);
          // Production composition has already matched the complete signed release through contract/engine.ts.
          if (start.bundleVersion !== dependencies.release.bundleVersion || start.engineVersion !== dependencies.release.engineVersion) throw analysisFailure("bad_request");
          Object.freeze(start.settings);
          clientSettings = start.settings;
          identity = schemas.cancel.strip().parse(start);
          claim(analyses, start.analysisId, binding);
          void run(start);
        });
      },
      advance(input) {
        return request(() => {
          const message = schemas.advance.parse(input), pending = waiting;
          if (!identity || !pending || !dependencies.sameIdentity(identity, message)
            || pending.expected && Object.entries(pending.expected).some(([key, value]) => message[key as keyof typeof message] !== value)) throw analysisFailure("bad_request");
          pending.resumePaid?.(message);
          waiting = undefined;
          pending.done.resolve(message);
        });
      },
      async cancel(input) {
        const message = schemas.cancel.parse(input);
        if (!identity || !dependencies.sameIdentity(identity, message)) { stop("bad_request"); throw analysisFailure("bad_request"); }
        // Abort new work before acknowledging; the original owners finish reconciliation and reaping.
        stop("cancelled");
      },
      async close() { stop("cancelled"); await Promise.all([dispose(true), reconciliation]); },
    };
  };
}
