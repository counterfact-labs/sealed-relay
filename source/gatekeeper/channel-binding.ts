import { PRODUCTION_EVIDENCE_VERSION, RELAY_CHANNEL_AUDIENCE, attestationChallenge } from "../contract/attestation.ts";
import { AttestationError } from "./attestation.ts";

export type EvidenceBinding = { audience: string; nonces: readonly string[] };
export type ChannelBinding = { exportedKeyMaterial: Uint8Array; challenge: string };

/** Both peers supply bytes from their actual TLS socket; the transport owns freshness and socket reuse. */
export function channelEvidenceBinding(binding: ChannelBinding): EvidenceBinding {
  try {
    attestationChallenge.parse({ version: PRODUCTION_EVIDENCE_VERSION, challenge: binding.challenge });
    if (!(binding.exportedKeyMaterial instanceof Uint8Array) || binding.exportedKeyMaterial.byteLength !== 32) throw new Error();
    return { audience: RELAY_CHANNEL_AUDIENCE,
      nonces: [Buffer.from(binding.exportedKeyMaterial).toString("base64url"), binding.challenge] };
  } catch {
    throw new AttestationError("Invalid production attestation channel binding");
  }
}
