import { AttestationError } from "./attestation-error.ts";

/** The channel and health protocols encode the same actual socket material. */
export function encodeChannelExporter(exportedKeyMaterial: Uint8Array): string {
  if (!(exportedKeyMaterial instanceof Uint8Array) || exportedKeyMaterial.byteLength !== 32) {
    throw new AttestationError("Invalid production attestation channel binding");
  }
  return Buffer.from(exportedKeyMaterial).toString("base64url");
}
