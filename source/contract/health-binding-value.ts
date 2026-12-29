import { createHash } from "node:crypto";
import { stableStringify } from "@counterfact-labs/analysis-core/llm/stable-json";
import type { RelayHealthRelease, RelayHealthFilesystem } from "./messages.ts";
import { RELAY_HEALTH_AUDIENCE } from "./relay-binding-constants.ts";
import { encodeChannelExporter } from "../gatekeeper/channel-exporter.ts";

/** Callers validate with the health input or response schema before calculating the shared binding. */
export function relayHealthBindingValue(input: { challenge: string; bootId: string;
  facts: RelayHealthRelease & RelayHealthFilesystem }, exportedKeyMaterial?: Uint8Array) {
  const { challenge, bootId, facts } = input;
  const factsNonce = createHash("sha256").update(stableStringify(facts)).digest("hex");
  const nonces = [challenge, bootId, factsNonce];
  if (exportedKeyMaterial !== undefined) nonces.push(encodeChannelExporter(exportedKeyMaterial));
  return { audience: RELAY_HEALTH_AUDIENCE, nonces };
}
