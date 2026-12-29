import { createHash, X509Certificate } from "node:crypto";
import { TLS_IDENTITY_AUDIENCE } from "./relay-binding-constants.ts";

/** Both publication and verification bind the DER public key, never the PEM text or whole leaf. */
export function tlsIdentityBindingValue(certificate: string) {
  const spki = new X509Certificate(certificate).publicKey.export({ type: "spki", format: "der" });
  return { audience: TLS_IDENTITY_AUDIENCE, nonces: [createHash("sha256").update(spki).digest("hex")] };
}
