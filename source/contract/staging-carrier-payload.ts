import { z } from "zod";
import { MAX_ATTESTATION_BYTES, productionEvidence } from "./attestation";

export const STAGING_NATIVE_REPORT_MAX_BYTES = 16 * 1024;
export const stagingNativeReportPayload = z.object({
  reportJson: z.string().max(STAGING_NATIVE_REPORT_MAX_BYTES).refine(value => Buffer.byteLength(value) <= STAGING_NATIVE_REPORT_MAX_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export const stagingCarrierPayload = z.object({ version: z.literal(1), pki: productionEvidence.shape.token,
  oidc: productionEvidence.shape.token, nativeReport: stagingNativeReportPayload.optional() }).strict();

// JWTs need no JSON escaping; each report byte can expand to a six-byte Unicode escape.
const framingBytes = Buffer.byteLength(JSON.stringify({ version: 1, pki: "", oidc: "",
  nativeReport: { reportJson: "", sha256: "0".repeat(64) } }));
export const STAGING_CARRIER_PAYLOAD_MAX_BYTES = 2 * MAX_ATTESTATION_BYTES + 6 * STAGING_NATIVE_REPORT_MAX_BYTES + framingBytes;
