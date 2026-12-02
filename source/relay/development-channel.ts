import { randomUUID } from "node:crypto";
import type { TLSSocket } from "node:tls";
import { createAnswerDelivery, dispatchRelayDelivery } from "./delivery";
import type { createRelayRuntime } from "./handle";
import { createAnalysisChannel } from "./analysis-channel";
import type { AnalysisChannelRuntime } from "./production-runtime-types";

/** Development authentication differs; answer challenges and durable receipts use the same delivery owner. */
export function createDevelopmentChannel(socket: TLSSocket, runtime: ReturnType<typeof createRelayRuntime>, analysis?: AnalysisChannelRuntime) {
  const connectionId = randomUUID();
  const delivery = createAnswerDelivery({ connectionId, now: Date.now,
    reportDelivery: runtime.reportDelivery, reportUndelivered: runtime.reportUndelivered });
  let attested = false, busy = false, perCall = false;
  const valid = () => { if (socket.destroyed) throw new Error(); };
  let timer: NodeJS.Timeout | undefined;
  const lifetime = { expiresMs: Date.now() + 60 * 60_000, unpaidDeadlineMs: Date.now() + 5 * 60_000, paid: false, now: Date.now,
    expireAt(deadlineMs: number) {
      clearTimeout(timer);
      timer = setTimeout(() => socket.destroy(), Math.max(1, deadlineMs - Date.now()));
      timer.unref();
    } };
  const analysisChannel = createAnalysisChannel({ runtime: analysis, binding: () => ({ connectionId, delivery, lifetime, valid }) });
  socket.once("close", () => {
    clearTimeout(timer);
    void analysisChannel.close().catch(() => {});
    void delivery.abandon().catch(() => {});
  });
  return {
    attest() { attested = true; },
    async dispatch(path: string, input: unknown): Promise<{ status: number; body: unknown }> {
      const cancelling = path === "/analysis/cancel";
      if (!attested || busy && !cancelling) { socket.destroy(); throw new Error("Invalid development exchange"); }
      if (!cancelling) busy = true;
      try {
        if (path.startsWith("/analysis/")) {
          if (perCall) throw new Error();
          return await analysisChannel.dispatch(path, input);
        }
        if (path === "/relay") {
          if (analysisChannel.hasSession()) throw new Error();
          perCall = true;
        }
        return await dispatchRelayDelivery(path, input, { connectionId, delivery, execute: runtime.execute,
          valid, lifetime,
        });
      } catch { socket.destroy(); throw new Error("Invalid development exchange"); }
      finally { if (!cancelling) busy = false; }
    },
  };
}
