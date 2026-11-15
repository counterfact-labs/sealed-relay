import { captureDispatchRequest } from "../contract/capture-dispatch";
import type { createCaptureDispatch } from "./capture-dispatch";
import { randomUUID } from "node:crypto";
import type { TLSSocket } from "node:tls";
import { attestationChallenge, DISABLED_PROBE_RECEIPTS_PATH, disabledProbeReceiptRequest,
  type DeliveryConfirmation, type DeliveryReceipt, type ProductionEvidence,
  type RelayRequest } from "../contract/messages.ts";
import { relayExportedKeyMaterial } from "../transport/tls-exporter.ts";
import { verifyWorkloadAttestation, type ChannelBinding, type WorkloadPolicy } from "../gatekeeper/production-attestation.ts";
import { validateWorkloadPolicy } from "../gatekeeper/trust/policy.ts";

import { createAnswerDelivery, dispatchRelayDelivery, type PreparedRelayAnswer, type DeliveryIdentity, type RelayDeliveryLifetime } from "./delivery";
import { createAnalysisDelivery } from "./analysis-delivery";
import type { AnalysisIdentity } from "../gatekeeper/analysis";
import type { AnalysisSession } from "@counterfact-labs/analysis-core/contracts/relay-analysis";
import type { RelayPlan } from "../contract/console";
import type { AnalysisChannelRuntime } from "./production-runtime-types";
export type { PreparedRelayAnswer } from "./delivery";

const UNPAID_ATTESTED_SOCKET_TIMEOUT_MS = 5 * 60_000;
export type ProductionChannelOptions = {
  channelEvidence(binding: ChannelBinding): Promise<ProductionEvidence>;
  captureDispatch?: ReturnType<typeof createCaptureDispatch>;
  disabledProbeReceipts?: ReturnType<typeof import("./disabled-probe-bridge").createDisabledProbeBridge>;
  execute(request: RelayRequest, connectionId: string): Promise<PreparedRelayAnswer>;
  /** Must be idempotent for the complete confirmation and acknowledge durable storage. */
  reportDelivery(confirmation: DeliveryConfirmation): Promise<DeliveryReceipt>;
  reportUndelivered?(identity: DeliveryIdentity, status: "unknown" | "failed"): Promise<unknown>;
  workloadPolicy: WorkloadPolicy;
  analysis?: AnalysisChannelRuntime;
  now?: () => number;
};

/** Per-socket state cannot be transferred to a resumed TLS session or a replacement HTTP connection. */
export function createRelayChannel(socket: TLSSocket, options: ProductionChannelOptions) {
  let workloadPolicy: WorkloadPolicy;
  try { workloadPolicy = validateWorkloadPolicy(options.workloadPolicy); }
  catch { throw new Error("Invalid relay channel exchange"); }
  const connectionId = randomUUID();
  const nowMs = options.now ? () => options.now!() * 1000 : Date.now;
  const now = () => Math.floor(nowMs() / 1000);
  let expires = 0, challenged = false, busy = false, closed = false;
  let lifetime: RelayDeliveryLifetime | undefined;
  const delivery = createAnswerDelivery({ connectionId, now: nowMs, reportDelivery: options.reportDelivery, reportUndelivered: options.reportUndelivered });
  let analysis: ReturnType<typeof createAnalysisDelivery> | undefined;
  let session: AnalysisSession<RelayPlan> | undefined;
  let perCall = false, captureSelected = false, disabledProbeSelected = false;
  let timer: NodeJS.Timeout | undefined;
  const close = () => {
    if (closed) return;
    closed = true;
    void session?.close().catch(() => {});
    void analysis?.close().catch(() => {});
    void delivery.abandon().catch(() => {});
    clearTimeout(timer);
    socket.destroy();
  };
  // A new handshake must never replace exporter material on an authenticated socket.
  socket.disableRenegotiation();
  socket.on("error", close);
  socket.once("close", close);
  socket.on("secure", close);
  const isAuthenticated = () => !closed && !socket.destroyed && expires > now();
  const valid = () => { if (!isAuthenticated()) throw new Error("Unauthenticated relay connection"); };
  function expireAt(deadlineMs: number) {
    clearTimeout(timer);
    timer = setTimeout(close, Math.max(1, deadlineMs - nowMs()));
    timer.unref();
  }
  // Health-only and incomplete handshakes cannot retain unauthenticated sockets indefinitely.
  expireAt(nowMs() + 30_000);

  async function dispatch(path: string, input: unknown): Promise<{ status: number; body: unknown }> {
    const cancelling = path === "/analysis/cancel";
    if (busy && !cancelling || closed) { close(); throw new Error("Invalid relay connection state"); }
    if (!cancelling) busy = true;
    try {
      if (path === "/attestation") {
        const challenge = attestationChallenge.parse(input);
        if (challenged) throw new Error();
        challenged = true;
        const binding = { challenge: challenge.challenge,
          exportedKeyMaterial: relayExportedKeyMaterial(socket) };
        const evidence = await options.channelEvidence(binding);
        const verified = await verifyWorkloadAttestation(evidence, binding, workloadPolicy, now());
        if (closed || socket.destroyed) throw new Error();
        expires = verified.exp;
        // Listings, reads and reservation acquisition deliberately share the unpaid deadline from attestation.
        // Only the existing host authorization owner extends it after accepting paid work.
        lifetime = { expiresMs: expires * 1000,
          unpaidDeadlineMs: Math.min(expires * 1000, nowMs() + UNPAID_ATTESTED_SOCKET_TIMEOUT_MS),
          paid: false, now: nowMs, expireAt };
        expireAt(lifetime.unpaidDeadlineMs);
        return { status: 200, body: evidence };
      }
      valid();
      if (captureSelected) throw new Error();
      if (path === DISABLED_PROBE_RECEIPTS_PATH) {
        if (!options.disabledProbeReceipts || perCall || analysis || session || delivery.hasPending()) throw new Error();
        disabledProbeSelected = true;
        const body = await options.disabledProbeReceipts(disabledProbeReceiptRequest.parse(input));
        valid();
        return { status: 200, body };
      }
      if (disabledProbeSelected) throw new Error();
      if (path === "/capture/dispatch") {
        if (!options.captureDispatch || perCall || analysis || session || delivery.hasPending()) throw new Error();
        captureSelected = true;
        const body = await options.captureDispatch(captureDispatchRequest.parse(input), connectionId, valid);
        valid();
        return { status: 200, body };
      }
      if (path.startsWith("/analysis/")) {
        const runtime = options.analysis;
        if (!runtime || perCall || analysis) throw new Error();
        let body: unknown;
        if (path === "/analysis/start") {
          if (session || delivery.hasPending()) throw new Error();
          session = runtime.create({ connectionId, delivery, lifetime: lifetime!, valid });
          body = await session.start(runtime.schemas.start.parse(input));
        } else if (path === "/analysis/advance" && session) {
          body = await session.advance(runtime.schemas.advance.parse(input));
        } else if (cancelling && session) {
          const identity = runtime.schemas.cancel.parse(input);
          await session.cancel(identity);
          body = runtime.schemas.cancelled.parse({ ...identity, type: "cancelled" });
        } else throw new Error();
        valid();
        return { status: 200, body: runtime.schemas.response.parse(body) };
      }
      if (path === "/relay") {
        if (analysis || session) throw new Error();
        perCall = true;
      }
      return await dispatchRelayDelivery(path, input, { connectionId, delivery, execute: options.execute, valid, lifetime });
    } catch {
      close();
      throw new Error("Invalid relay channel exchange");
    } finally { if (!cancelling) busy = false; }
  }
  return { dispatch, close, isAuthenticated, analysisDelivery(identity: AnalysisIdentity) {
    valid();
    if (disabledProbeSelected || analysis || session || delivery.hasPending()) throw new Error("Invalid relay connection state");
    analysis = createAnalysisDelivery({ identity, delivery,
      onPending: deadlineMs => expireAt(Math.min(expires * 1000, deadlineMs)) });
    return analysis;
  } };
}
