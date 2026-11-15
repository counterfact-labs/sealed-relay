import { relayAnswer, relayRequest, type RelayRequest } from "../contract/messages";
import { randomBytes } from "node:crypto";
import { deliveryConfirmation, deliveryReceipt, relayAnswerFrame, RELAY_MAX_FRAME_BYTES,
  type DeliveryConfirmation, type DeliveryReceipt, type RelayAnswer } from "../contract/messages";

export type DeliveryIdentity = Pick<DeliveryConfirmation, "callId" | "attemptId" | "connectionId">;
export type PreparedRelayAnswer = { answer: RelayAnswer; attemptId?: string; deadlineMs?: number };
export type RelayDeliveryLifetime = {
  unpaidDeadlineMs: number;
  expiresMs: number;
  paid: boolean;
  now(): number;
  expireAt(deadlineMs: number): void;
};
export class DeliveryReportError extends Error {
  constructor() { super("Delivery reporting unavailable"); }
}

/** Shared by the socket transport and offline answer transports; constructing a frame proves no delivery. */
export function createAnswerDelivery(options: {
  connectionId: string;
  now: () => number;
  reportDelivery(confirmation: DeliveryConfirmation): Promise<DeliveryReceipt>;
  reportUndelivered?(identity: DeliveryIdentity, status: "unknown" | "failed"): Promise<unknown>;
}) {
  let pending: { confirmation: DeliveryConfirmation; deadlineMs: number } | undefined;
  let completion: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  let reporting = false, triedConfirmation = false;
  return {
    hasPending: () => pending !== undefined,
    prepare(callId: string, prepared: PreparedRelayAnswer, carrierChallenge?: string, validate?: (frame: ReturnType<typeof relayAnswerFrame.parse>) => void) {
      if (pending) throw new Error("Outstanding answer confirmation");
      const delivery = prepared.answer.ok ? { confirmation: { callId, attemptId: prepared.attemptId,
        connectionId: options.connectionId, challenge: carrierChallenge ?? randomBytes(32).toString("hex") }, deadlineMs: prepared.deadlineMs } : undefined;
      const frame = relayAnswerFrame.parse({ answer: prepared.answer, ...(delivery ? { delivery } : {}) });
      if (Buffer.byteLength(JSON.stringify(frame)) > RELAY_MAX_FRAME_BYTES || frame.delivery && frame.delivery.deadlineMs <= options.now()) {
        throw new Error("Invalid complete answer frame");
      }
      // A transport must validate all outgoing frames before an unsent answer can become uncertain delivery.
      validate?.(frame);
      pending = frame.delivery;
      triedConfirmation = false;
      return frame;
    },
    waitForConfirmation() {
      if (!pending) return Promise.resolve();
      completion ??= Promise.withResolvers<void>();
      return completion.promise;
    },
    async confirm(input: unknown) {
      const confirmation = deliveryConfirmation.parse(input);
      if (reporting || !pending || pending.deadlineMs <= options.now() ||
        (Object.keys(confirmation) as (keyof DeliveryConfirmation)[]).some(key => confirmation[key] !== pending!.confirmation[key])) {
        throw new Error("Invalid answer confirmation");
      }
      reporting = true;
      triedConfirmation = true;
      try {
        let receipt: DeliveryReceipt;
        try { receipt = deliveryReceipt.parse(await options.reportDelivery(confirmation)); }
        catch { throw new DeliveryReportError(); }
        // A persisted receipt remains delivery even when its acknowledgment arrives after the deadline.
        pending = undefined;
        completion?.resolve();
        completion = undefined;
        return receipt;
      } finally { reporting = false; }
    },
    async abandon(status: "unknown" | "failed" = "unknown") {
      const outstanding = pending;
      pending = undefined;
      completion?.reject(new Error("Answer delivery interrupted"));
      completion = undefined;
      // A lost receipt acknowledgment may already be durable; never overwrite it with uncertainty.
      if (outstanding && !triedConfirmation) {
        const { callId, attemptId, connectionId } = outstanding.confirmation;
        await options.reportUndelivered?.({ callId, attemptId, connectionId }, status);
      }
    },
  };
}

/** Both authenticated channels execute, frame and confirm answers through this owner. */
export async function dispatchRelayDelivery(path: string, input: unknown, options: {
  connectionId: string;
  delivery: ReturnType<typeof createAnswerDelivery>;
  execute(request: RelayRequest, connectionId: string): Promise<PreparedRelayAnswer>;
  valid(): void;
  lifetime?: RelayDeliveryLifetime;
}): Promise<{ status: number; body: unknown }> {
  const { delivery, lifetime } = options;
  if (path === "/relay") {
    if (delivery.hasPending()) throw new Error();
    const request = relayRequest.parse(input);
    if (!request.callId) throw new Error();
    if (lifetime) {
      if (!lifetime.paid && lifetime.now() >= lifetime.unpaidDeadlineMs) throw new Error();
      // Running calls are not idle; only an authorized attempt removes the fixed unpaid deadline.
      lifetime.expireAt(lifetime.expiresMs);
    }
    const prepared = await options.execute(request, options.connectionId);
    options.valid();
    if (lifetime) {
      lifetime.paid ||= prepared.attemptId !== undefined;
      if (!lifetime.paid) {
        if (lifetime.now() >= lifetime.unpaidDeadlineMs) throw new Error();
        lifetime.expireAt(lifetime.unpaidDeadlineMs);
      }
    }
    const answer = relayAnswer.parse(prepared.answer);
    if (answer.nonce !== request.nonce) throw new Error();
    const frame = delivery.prepare(request.callId, { ...prepared, answer });
    if (frame.delivery && lifetime) lifetime.expireAt(Math.min(lifetime.expiresMs, frame.delivery.deadlineMs));
    return { status: 200, body: frame };
  }
  if (path === "/delivery") {
    let receipt: DeliveryReceipt;
    try { receipt = await delivery.confirm(input); }
    catch (error) {
      // Only a durable-report failure permits a same-socket retry.
      if (!(error instanceof DeliveryReportError)) throw new Error();
      return { status: 503, body: { code: "delivery_unavailable" } };
    }
    options.valid();
    if (lifetime) lifetime.expireAt(lifetime.expiresMs);
    return { status: 200, body: receipt };
  }
  throw new Error();
}
