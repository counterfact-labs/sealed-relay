import { createCipheriv, randomBytes } from "node:crypto";
import { relayAnswer, RELAY_MAX_FRAME_BYTES } from "../contract/messages";
import { analysisAdvance, analysisCallFailure, analysisClientFailureCode, analysisCancel } from "@counterfact-labs/analysis-core/contracts/relay-analysis";
import { unredactedAnswer } from "../contract/public-report";
import { SEALED_CHUNK_BYTES, sealedDelivery, sameIdentity, sealedDeliveryHeader, sealedDeliveryCommitment,
  type AnalysisIdentity, type SealedDelivery, type AnalysisDeliveryFrame } from "../gatekeeper/analysis";
import type { createAnswerDelivery, PreparedRelayAnswer } from "./delivery";

/** One key stays in relay memory for one session; the ordinary delivery owner still decides every receipt. */
export function createAnalysisDelivery(options: {
  identity: AnalysisIdentity;
  delivery: ReturnType<typeof createAnswerDelivery>;
  onPending?(deadlineMs: number): void;
  clientSettings?: import("@counterfact-labs/analysis-core/settings").CoreSettings;
}) {
  const identity = analysisCancel.parse(options.identity), key = randomBytes(32);
  let queue: Promise<unknown> = Promise.resolve(), closed = false;
  let continuation: { type: "chunk" | "delivery"; chunk?: number; callId: string; attemptId: string | null; sequence: number;
    done: ReturnType<typeof Promise.withResolvers<void>> } | undefined;
  const close = async () => {
    closed = true;
    key.fill(0);
    continuation?.done.reject(new Error("Analysis delivery interrupted"));
    continuation = undefined;
    await options.delivery.abandon();
  };
  const prepare = (callId: string, prepared: PreparedRelayAnswer, sequence: number, nonce: string): SealedDelivery[] => {
    if (closed || options.delivery.hasPending()) throw new Error("Analysis delivery unavailable");
    const answer = relayAnswer.parse(prepared.answer);
    if (answer.nonce !== nonce) throw new Error("Invalid answer identity");
    if (!answer.ok) throw new Error("No successful answer to deliver");
    unredactedAnswer(answer);
    const plaintext = Buffer.from(JSON.stringify(answer));
    try {
      if (plaintext.length > RELAY_MAX_FRAME_BYTES) throw new Error("Invalid complete answer frame");
      const iv = randomBytes(12);
      const base = { ...identity, type: "sealed_delivery" as const, sequence, callId, attemptId: prepared.attemptId!,
        algorithm: "AES-256-GCM" as const, iv: iv.toString("base64"), chunks: Math.ceil(plaintext.length / SEALED_CHUNK_BYTES) };
      const header = sealedDeliveryHeader(base);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(header));
      const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]), tag = cipher.getAuthTag();
      // This is an honest receiver's integrity check. Ordered writes and chunk requests govern delivery, as in the baseline.
      const challenge = sealedDeliveryCommitment(header).update(ciphertext).update(tag).digest("hex");
      let frames: SealedDelivery[] = [];
      const frame = options.delivery.prepare(callId, { ...prepared, answer }, challenge, envelope => {
        frames = Array.from({ length: base.chunks }, (_, chunk) => sealedDelivery.parse({ ...base, chunk,
          ciphertext: ciphertext.subarray(chunk * SEALED_CHUNK_BYTES, (chunk + 1) * SEALED_CHUNK_BYTES).toString("base64"),
          ...(chunk === base.chunks - 1 ? { tag: tag.toString("base64"), delivery: envelope.delivery } : {}) }));
      });
      options.onPending?.(frame.delivery!.deadlineMs);
      return frames;
    } finally { plaintext.fill(0); }
  };
  return {
    resume(input: unknown) {
      try {
        const message = analysisAdvance.parse(input);
        if (closed || !continuation || (message.type !== "delivery" && message.type !== "chunk")
          || message.type !== continuation.type || !sameIdentity(identity, message)
          || message.callId !== continuation.callId || message.attemptId !== continuation.attemptId
          || message.sequence !== continuation.sequence
          || (message.type === "chunk" ? message.chunk !== continuation.chunk : options.delivery.hasPending())) {
          throw new Error();
        }
        continuation.done.resolve();
        continuation = undefined;
      } catch {
        void close().catch(() => {});
        throw new Error("Invalid delivery continuation");
      }
    },
    run(input: { callId: string; nonce: string; sequence: number | (() => number); signal?: AbortSignal;
      execute(): Promise<PreparedRelayAnswer>; publish(frames: AnalysisDeliveryFrame[]): Promise<void> }) {
      input = { ...input };
      const work = queue.then(async () => {
        if (closed || input.signal?.aborted) throw new Error("Analysis delivery cancelled");
        try {
          const sequence = typeof input.sequence === "function" ? input.sequence() : input.sequence;
          const prepared = await input.execute();
          if (closed) throw new Error("Analysis delivery cancelled");
          if (prepared.answer.nonce !== input.nonce) throw new Error("Invalid answer identity");
          const frames = prepared.answer.ok ? prepare(input.callId, prepared, sequence, input.nonce)
            : [analysisCallFailure.parse({ ...identity, type: "call_failed", sequence,
              callId: input.callId, attemptId: prepared.attemptId ?? null, code: analysisClientFailureCode(prepared.answer.code, options.clientSettings ?? {}) })];
          const confirmed = options.delivery.waitForConfirmation();
          // Socket closure may reject while the response writer is still draining.
          void confirmed.catch(() => {});
          for (const [index, frame] of frames.entries()) {
            const last = index === frames.length - 1;
            const continued = Promise.withResolvers<void>();
            void continued.promise.catch(() => {});
            continuation = { type: last ? "delivery" : "chunk", ...(last ? {} : { chunk: index + 1 }),
              callId: input.callId, attemptId: prepared.attemptId ?? null, sequence: sequence + (last ? 1 : 0), done: continued };
            // Finish each HTTP response before releasing another chunk or waiting on the same socket.
            await input.publish([frame]);
            if (last) await confirmed;
            await continued.promise;
            if (closed) throw new Error("Analysis delivery cancelled");
          }
          return prepared.answer;
        } catch {
          await close().catch(() => {});
          throw new Error("Analysis delivery interrupted");
        }
      });
      queue = work.catch(() => {});
      return work;
    },
    close,
  };
}
