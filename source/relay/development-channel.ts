import { randomUUID } from "node:crypto";
import type { TLSSocket } from "node:tls";
import { createAnswerDelivery, dispatchRelayDelivery } from "./delivery";
import type { createRelayRuntime } from "./handle";

/** Development authentication differs; answer challenges and durable receipts use the same delivery owner. */
export function createDevelopmentChannel(socket: TLSSocket, runtime: ReturnType<typeof createRelayRuntime>) {
  const connectionId = randomUUID();
  const delivery = createAnswerDelivery({ connectionId, now: Date.now,
    reportDelivery: runtime.reportDelivery, reportUndelivered: runtime.reportUndelivered });
  let attested = false, busy = false;
  socket.once("close", () => { void delivery.abandon().catch(() => {}); });
  return {
    attest() { attested = true; },
    async dispatch(path: string, input: unknown): Promise<{ status: number; body: unknown }> {
      if (!attested || busy) { socket.destroy(); throw new Error("Invalid development exchange"); }
      busy = true;
      try {
        return await dispatchRelayDelivery(path, input, { connectionId, delivery, execute: runtime.execute,
          valid() { if (socket.destroyed) throw new Error(); },
        });
      } catch { socket.destroy(); throw new Error("Invalid development exchange"); }
      finally { busy = false; }
    },
  };
}
