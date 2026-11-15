import { RelayProtocolError } from "@counterfact-labs/analysis-core/contracts/model-errors";
import { deliveryReceipt, type DeliveryConfirmation } from "../contract/messages.ts";

export class RelayConnectionError extends Error {
  override name = "RelayConnectionError";
  constructor(readonly reason: "relay_unreachable" | "relay_closed" | "relay_local_closed" = "relay_unreachable") { super("Relay connection failed"); }
}

export type ExchangeOptions = {
  development?: boolean;
  enqueue?: <T>(operation: () => Promise<T>) => Promise<T>;
  exchange(path: string, input: unknown, maxBytes: number, waitMs?: number, onDispatch?: () => void): Promise<{ status: number; body: unknown }>;
  valid(): void;
  close(): void;
  remainingEvidenceMs(): number;
};

/** Both carriers retry the same confirmation, never another paid request. */
export async function acknowledgeDelivery(options: Pick<ExchangeOptions, "valid" | "exchange">,
  confirmation: DeliveryConfirmation) {
  for (let attempt = 0; attempt < 2; attempt++) {
    options.valid();
    const receipt = await options.exchange("/delivery", confirmation, 1024);
    if (receipt.status === 200) { if (!deliveryReceipt.safeParse(receipt.body).success) throw new RelayProtocolError(); return; }
  }
  throw new RelayConnectionError();
}
