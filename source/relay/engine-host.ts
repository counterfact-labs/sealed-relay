import { callRefusalReason } from "../packages/core/src/contracts/call-refusal";
import { StructuredOutputError } from "../packages/core/src/contracts/model-errors";
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { EngineProgram } from "../bundle/seal/engine";
import { relayModel } from "../gatekeeper/model";
import type { ModelExecutor } from "../packages/core/src/llm/execution";
import { PASS_CALL_TIMEOUT_MS } from "../packages/core/src/requests/planned-limits";
import { allowsLocalAnswerRetry, type ExecutionRequest } from "../packages/core/src/contracts/requests";
import { analysisFailure, analysisCallFailureCode, analysisFailureCode, type AnalysisFailureCode } from "../packages/core/src/contracts/relay-analysis";
import { ENGINE_PROCESS_FRAME_BYTES, type AsyncEngineSpawner, type ConfinedEngine, type ConfinedSession,
  type EngineInitializationLimits } from "../packages/core/src/contracts/engine-process";
import type { CreateBoundedChunkReader, SplitBoundedBytes } from "../packages/core/src/contracts/bounded-chunks";
import { EngineProcessPeer } from "./engine-process-peer";
import type { ProcessOwners, ProcessMessage, ProcessRequest } from "./engine-process-state";
import type { AnalysisSessionPorts, Runtime } from "./production-runtime-types";

export type EngineHostOptions = {
  spawner: AsyncEngineSpawner;
  owners: ProcessOwners;
  chunks: { createBoundedChunkReader: CreateBoundedChunkReader; splitBoundedBytes: SplitBoundedBytes };
  initialization: Pick<EngineProgram, "identity" | "imports"> & { streams: Readonly<Record<keyof EngineInitializationLimits, Uint8Array>> };
  timeoutMs: number;
};
type Input = EngineHostOptions & { runtime: Runtime; bundleVersion: string; ports: AnalysisSessionPorts; onClose?(): void };
type Call = { request: ExecutionRequest; model: ModelExecutor; failure: AnalysisFailureCode; succeeded: boolean };

/** One session owns the child socket; existing relay owners retain rendering, paid attempts and delivery. */
export async function createConfinedSession(input: Input): Promise<ConfinedSession> {
  const { ports } = input;
  const abort = new AbortController(), ready = Promise.withResolvers<void>();
  void ready.promise.catch(() => {});
  const calls = new Map<string, Call>();
  let engine: ConfinedEngine | undefined, spawning: Promise<ConfinedEngine> | undefined, peer: EngineProcessPeer | undefined;
  let stopped = false, cancelled = false, cleanup: Promise<void> | undefined;
  let executing = 0;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let progress: Promise<void> | undefined;
  let pendingPhase: Parameters<AnalysisSessionPorts["progress"]["checkpoint"]>[0] | undefined;
  const failure = () => analysisFailure(cancelled ? "cancelled" : "unavailable");
  const current = () => {
    if (stopped) throw failure();
    abort.signal.throwIfAborted();
    ports.reads?.signal?.throwIfAborted(); ports.progress.signal?.throwIfAborted();
    ports.progress.assertHeld();
  };
  const close = (): Promise<void> => {
    if (cleanup) return cleanup;
    stopped = true; abort.abort(); ready.reject(failure());
    clearTimeout(watchdog);
    peer?.close(); calls.clear(); pendingPhase = undefined;
    ports.reads?.signal?.removeEventListener("abort", cancelFromPort);
    ports.progress.signal?.removeEventListener("abort", cancelFromPort);
    engine?.channel.off("close", lost); engine?.channel.off("error", lost); engine?.channel.off("end", lost);
    // Kill/reap this engine even if its customer delivery cleanup fails. Never close the shared spawner.
    cleanup = Promise.allSettled([Promise.resolve().then(async () => {
      const child = engine ?? await spawning?.catch(() => undefined);
      await child?.close();
    }), Promise.resolve().then(() => ports.calls?.delivery.close())]).then(results => {
      if (results.some(result => result.status === "rejected")) throw failure();
    }).finally(() => { try { input.onClose?.(); } catch { /* Cleanup notification has no authority over the session. */ } });
    return cleanup;
  };
  const lost = () => { void close().catch(() => {}); };
  const cancelFromPort = () => { cancelled = true; lost(); };
  function activity() {
    if (stopped) return;
    clearTimeout(watchdog);
    if (executing && !ports.lifetime) return;
    const remaining = ports.lifetime ? Math.max(0, ports.lifetime.expiresMs - ports.lifetime.now()) : input.timeoutMs;
    // Host-owned calls pause child inactivity, but never the captured attestation deadline.
    watchdog = setTimeout(lost, executing ? remaining : Math.min(input.timeoutMs, remaining));
  }
  async function bounded<T>(work: Promise<T>, closeOnFailure = true): Promise<T> {
    let interrupted: (() => void) | undefined;
    try {
      return await Promise.race([work, new Promise<never>((_resolve, reject) => {
        interrupted = () => reject(failure());
        abort.signal.addEventListener("abort", interrupted, { once: true });
        if (abort.signal.aborted) interrupted();
      })]);
    } catch { if (closeOnFailure) lost(); throw failure(); }
    finally { if (interrupted) abort.signal.removeEventListener("abort", interrupted); }
  }
  function callFor(message: Extract<ProcessRequest, { type: "model" }>): Call {
    const prior = calls.get(message.logicalCallId);
    if (prior) {
      if (prior.succeeded && !allowsLocalAnswerRetry(prior.request, message.retry) || !isDeepStrictEqual(message.request, prior.request)) throw failure();
      return prior;
    }
    if (calls.size >= 4096) throw failure();
    const call: Call = { request: message.request, failure: "unavailable", succeeded: false, model: undefined! };
    call.model = relayModel({ bundleVersion: input.bundleVersion,
      reservationId: ports.calls.reservationId, reservationToken: ports.calls.reservationToken, signal: abort.signal,
      client: { async call(request) {
        current();
        const nonce = randomBytes(32).toString("hex");
        const answer = await ports.calls.delivery.run({ callId: request.callId, nonce, sequence: () => ports.calls.nextSequence(), signal: abort.signal,
          async execute() {
            // The delivery queue can wait on the customer; authority must still hold when the attempt actually starts.
            current(); await input.runtime.checkPolicy(); current();
            executing++; activity();
            const timer = setTimeout(lost, PASS_CALL_TIMEOUT_MS);
            try { return await bounded(input.runtime.execute({ ...request, nonce }, ports.calls.connectionId, current, undefined, abort.signal), false); }
            finally { clearTimeout(timer); executing--; activity(); }
          }, async publish(frames) { await ports.calls.publish(frames); activity(); } });
        if (!answer.ok) call.failure = analysisCallFailureCode(answer.code);
        return answer;
      } } });
    calls.set(message.logicalCallId, call);
    return call;
  }
  async function onRequest(message: ProcessRequest): Promise<ProcessMessage> {
    current(); await progress; current();
    const reply = { type: "reply" as const, requestId: message.requestId };
    if (message.type === "list") {
      const { snapshot, commit, files, cursor, complete, entriesVisited, truncated } = await ports.reads.list(message.cursor);
      current();
      return { ...reply, operation: "list", manifest: { snapshot, commit, files, ...(cursor === undefined ? {} : { cursor }), complete, entriesVisited, truncated } };
    }
    if (message.type === "read") {
      const files = await ports.reads.read(message.files); current();
      return { ...reply, operation: "read", files: [...files] };
    }
    if (message.type === "clock") {
      const elapsedMs = await ports.progress.elapsedMs(); current();
      return { ...reply, operation: "clock", elapsedMs };
    }
    if (message.type !== "model") throw failure();
    const call = callFor(message);
    try {
      const model = message.retry ? call.model.withRetry!(message.retry) : call.model;
      const parsed = input.owners.modelAnswer.safeParse(await model.execute(call.request, { signal: abort.signal }));
      if (!parsed.success) throw new StructuredOutputError();
      const answer = parsed.data;
      current(); call.succeeded = true;
      return { ...reply, operation: "model", answer };
    } catch (error) {
      current();
      const code = analysisFailureCode.safeParse(error && typeof error === "object" && "code" in error ? error.code : undefined);
      if (code.success) call.failure = code.data;
      const refusal = callRefusalReason.safeParse(error && typeof error === "object" && "refusalReason" in error ? error.refusalReason : undefined);
      return { type: "refused", requestId: message.requestId, operation: "model", code: call.failure,
        ...(call.failure === "reservation" && refusal.success ? { refusalReason: refusal.data } : {}) };
    }
  }
  try {
    if (!Number.isSafeInteger(input.timeoutMs) || input.timeoutMs <= 0 || input.timeoutMs > 0x7fffffff) throw failure();
    current();
    ports.reads?.signal?.addEventListener("abort", cancelFromPort, { once: true });
    ports.progress.signal?.addEventListener("abort", cancelFromPort, { once: true });
    activity();
    spawning = input.spawner.spawn({ signal: abort.signal, deadlineMs: Date.now() + (ports.lifetime
      ? Math.max(0, ports.lifetime.expiresMs - ports.lifetime.now()) : input.timeoutMs) });
    const spawned = await bounded(spawning);
    engine = spawned;
    activity();
    spawned.channel.once("close", lost); spawned.channel.once("error", lost); spawned.channel.once("end", lost);
    peer = new EngineProcessPeer({ role: "host", channel: spawned.channel, owners: input.owners, chunks: input.chunks,
      async onRequest(message) {
        activity();
        const reply = await onRequest(message);
        activity();
        return reply;
      },
      onEvent(event) {
        activity();
        if (event.message.type === "ready") ready.resolve();
        else if (event.message.type === "progress") {
          // A slow checkpoint retains one latest phase instead of a child-controlled queue.
          pendingPhase = event.message.code;
          if (progress) return;
          progress = Promise.resolve().then(async () => {
            while (pendingPhase !== undefined) {
              const phase = pendingPhase;
              pendingPhase = undefined;
              current(); await ports.progress.checkpoint(phase); activity();
            }
          }).finally(() => { progress = undefined; });
          void progress.catch(lost);
        }
      } });
    const active = peer;
    await bounded((async () => {
      for (const stream of ["program", "instructions", "answerFormats"] as const) {
        const envelope = { type: "load_chunk" as const, requestId: 1, stream };
        const limits = input.owners.initialization[stream];
        const overhead = Buffer.byteLength(JSON.stringify(envelope)) - 1;
        const chunks = input.chunks.splitBoundedBytes(input.initialization.streams[stream], `load-${stream}`,
          { ...limits, frameBytes: Math.min(limits.frameBytes, ENGINE_PROCESS_FRAME_BYTES) - overhead });
        const { streamId, totalBytes, sha256 } = chunks[0];
        await active.send({ type: "load_begin", requestId: 1, stream, identity: input.initialization.identity,
          imports: input.initialization.imports, header: { streamId, totalBytes, sha256, chunks: chunks.length } });
        activity();
        for (const chunk of chunks) { await active.send({ ...chunk, ...envelope }); activity(); }
        await active.send({ type: "load_end", requestId: 1, stream, streamId });
        activity();
      }
      await ready.promise;
    })());
    const request = async (message: Parameters<EngineProcessPeer["request"]>[0]) => {
      let code: AnalysisFailureCode | undefined;
      try {
        current();
        activity();
        const response = await bounded((async () => {
          const value = await active.request(message);
          await progress; current(); activity();
          return value;
        })());
        if (response.type === "refused") { code = response.code; throw analysisFailure(code); }
        return response;
      } catch {
        lost();
        throw analysisFailure(cancelled ? "cancelled" : code ?? "unavailable");
      }
    };
    return Object.freeze({
      async prepare(value) {
        const reply = await request({ type: "prepare", ...value });
        if (reply.type !== "prepared") throw failure();
        return reply.prepared;
      },
      async run(options) {
        const reply = await request({ type: "run", ...options });
        if (reply.type !== "result") throw failure();
        return reply.report;
      },
      async cancel() { cancelled = true; await close(); },
      close,
    } satisfies ConfinedSession);
  } catch { await close().catch(() => {}); throw failure(); }
}
