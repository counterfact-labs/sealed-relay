import { z } from "zod";
import { relayHealthBinding } from "./health-binding";
import { evidenceBinding } from "./attestation";

export { stagingCarrierPayload } from "./staging-carrier-payload";

const hash = z.string().regex(/^[a-f0-9]{64}$/);

/** PKI and OIDC attest the same fresh health facts and the compiled encryption recipient. */
export function stagingEvidenceBinding(health: unknown, tokenAudience: string, recipientSha256: string, nativeReportSha256?: string) {
  const base = relayHealthBinding(health);
  return evidenceBinding.parse({ audience: tokenAudience, nonces: [...base.nonces, hash.parse(recipientSha256),
    ...(nativeReportSha256 === undefined ? [] : [hash.parse(nativeReportSha256)])] });
}
