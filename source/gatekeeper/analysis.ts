import { createHash } from "node:crypto";
import { z } from "zod";
import { analysisAdvance, analysisCallFailure, analysisSealedDeliverySchema, sameIdentity, type AnalysisIdentity } from "@counterfact-labs/analysis-core/contracts/relay-analysis";
import { deliveryConfirmation, RELAY_MAX_FRAME_BYTES } from "../contract/messages";
import { acknowledgeDelivery, RelayConnectionError, type ExchangeOptions } from "./delivery-exchange.ts";
import { isPublicModelError, RelayProtocolError } from "@counterfact-labs/analysis-core/contracts/model-errors";

export const sealedDelivery = analysisSealedDeliverySchema({ deliveryConfirmation });
export type SealedDelivery = z.infer<typeof sealedDelivery>;
const deliveryFrame = z.union([sealedDelivery, analysisCallFailure]);
export type AnalysisDeliveryFrame = z.infer<typeof deliveryFrame>;
export { sameIdentity };
export type { AnalysisIdentity };
// Base64 expansion and the bounded identity leave room inside the wire owner's 1 MiB frame.
export const SEALED_CHUNK_BYTES = 700_000;

/** Received data failures expose a category, never parser diagnostics or source text. */
export function relayProtocolValue<T>(read: () => T): T {
  try { return read(); }
  catch { throw new RelayProtocolError(); }
}

/** Both ends use these exact authenticated coordinates, independent of object key order. */
export function sealedDeliveryHeader(frame: Omit<SealedDelivery, "ciphertext" | "chunk" | "tag" | "delivery">) {
  return JSON.stringify(["counterfact.sealed-delivery.v1", frame.protocol, frame.analysisId, frame.nonce,
    frame.bundleVersion, frame.engineVersion, frame.sequence, frame.callId, frame.attemptId, frame.algorithm, frame.iv, frame.chunks]);
}

export function sealedDeliveryCommitment(header: string) {
  return createHash("sha256").update("counterfact.complete-answer.v1\n").update(header).update("\n");
}

/** Send this only after receive() confirms the complete carrier and its durable receipt. */
export function deliveryContinuation<S extends z.ZodType = typeof analysisAdvance>(frame: AnalysisDeliveryFrame, schema: S = analysisAdvance as unknown as S): z.output<S> {
  if (frame.type === "sealed_delivery" && !frame.delivery) throw new RelayConnectionError();
  const { protocol, analysisId, nonce, bundleVersion, engineVersion, callId, attemptId } = frame;
  return schema.parse({ protocol, analysisId, nonce, bundleVersion, engineVersion,
    type: "delivery", sequence: frame.sequence + 1, callId, attemptId });
}

export function chunkContinuation<S extends z.ZodType = typeof analysisAdvance>(frame: SealedDelivery, schema: S = analysisAdvance as unknown as S): z.output<S> {
  if (frame.chunk >= frame.chunks - 1) throw new RelayConnectionError();
  const { protocol, analysisId, nonce, bundleVersion, engineVersion, callId, attemptId, sequence } = frame;
  return schema.parse({ protocol, analysisId, nonce, bundleVersion, engineVersion,
    type: "chunk", sequence, callId, attemptId, chunk: frame.chunk + 1 });
}

/** TLS authenticates the sender; the hash checks integrity for an honest receiver, not proof of receipt. */
export function createAnalysisReceiver(options: Pick<ExchangeOptions, "valid" | "exchange" | "close"> & { identity: AnalysisIdentity; frameSchema?: z.ZodType<AnalysisDeliveryFrame> }) {
  const identity = { ...options.identity };
  let pending: { header: string; sequence: number; chunk: number; bytes: number; hash: ReturnType<typeof sealedDeliveryCommitment> } | undefined;
  const seen = new Set<string>();
  let busy = false, closed = false;
  const close = () => { closed = true; pending = undefined; seen.clear(); options.close(); };
  return {
    close,
    async receive(input: unknown, sequence: number): Promise<boolean> {
      if (busy || closed) { close(); throw new RelayConnectionError(); }
      busy = true;
      let validating = false;
      try {
        options.valid();
        validating = true;
        const frame = (options.frameSchema ?? deliveryFrame).parse(input);
        const replayId = frame.attemptId ?? `${frame.callId}:${frame.sequence}`;
        if (!sameIdentity(identity, frame)
          || frame.sequence !== sequence || seen.has(replayId)) throw new Error();
        if (frame.type === "call_failed") {
          if (pending) throw new Error();
          seen.add(replayId);
          return true;
        }
        if (frame.chunks > Math.ceil(RELAY_MAX_FRAME_BYTES / SEALED_CHUNK_BYTES)) throw new Error();
        const header = sealedDeliveryHeader(frame);
        pending ??= { header, sequence, chunk: 0, bytes: 0, hash: sealedDeliveryCommitment(header) };
        if (pending.header !== header || pending.sequence !== sequence || frame.chunk !== pending.chunk) throw new Error();
        const ciphertext = Buffer.from(frame.ciphertext, "base64");
        const last = frame.chunk === frame.chunks - 1;
        if (ciphertext.toString("base64") !== frame.ciphertext || ciphertext.length > SEALED_CHUNK_BYTES
          || !last && ciphertext.length !== SEALED_CHUNK_BYTES) throw new Error();
        pending.bytes += ciphertext.length;
        if (pending.bytes > RELAY_MAX_FRAME_BYTES) throw new Error();
        pending.hash.update(ciphertext);
        pending.chunk++;
        if (!last) return false;
        const tag = Buffer.from(frame.tag!, "base64");
        const confirmation = frame.delivery!.confirmation;
        if (tag.toString("base64") !== frame.tag || pending.hash.update(tag).digest("hex") !== confirmation.challenge) throw new Error();
        // No local clock comparison: the relay retains the authorization's original deadline.
        validating = false;
        await acknowledgeDelivery(options, confirmation);
        if (closed) throw new RelayConnectionError();
        seen.add(frame.attemptId);
        pending = undefined;
        return true;
      } catch (error) {
        close();
        if (isPublicModelError(error)) throw error;
        if (validating) throw new RelayProtocolError();
        throw new RelayConnectionError(error instanceof RelayConnectionError ? error.reason : undefined);
      } finally { busy = false; }
    },
  };
}
