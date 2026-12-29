import { PRODUCTION_EVIDENCE_VERSION, RELAY_CHANNEL_AUDIENCE, attestationChallenge } from "../contract/attestation.ts";
import { AttestationError } from "./attestation.ts";
import { encodeChannelExporter } from "./channel-exporter.ts";

export { encodeChannelExporter } from "./channel-exporter.ts";

export type EvidenceBinding = { audience: string; nonces: readonly string[] };
export type ChannelBinding = { exportedKeyMaterial: Uint8Array; challenge: string };

/** Both peers supply bytes from their actual TLS socket; the transport owns freshness and socket reuse. */
export function channelEvidenceBinding(binding: ChannelBinding): EvidenceBinding {
  try {
    attestationChallenge.parse({ version: PRODUCTION_EVIDENCE_VERSION, challenge: binding.challenge });
    return { audience: RELAY_CHANNEL_AUDIENCE,
      nonces: [encodeChannelExporter(binding.exportedKeyMaterial), binding.challenge] };
  } catch {
    throw new AttestationError("Invalid production attestation channel binding");
  }
}
