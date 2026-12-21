import { z } from "zod";
import { decodeBase64url } from "../transport/base64url";
import { STAGING_CARRIER_PAYLOAD_MAX_BYTES as PRIVATE_CARRIER_PLAINTEXT_BYTES } from "./staging-carrier-payload";

export { PRIVATE_CARRIER_PLAINTEXT_BYTES };
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const encoded = (max: number, length?: number) => z.string().max(Math.ceil(max * 4 / 3)).refine(value => {
  try { const bytes = decodeBase64url(value); return bytes.length <= max && (length === undefined || bytes.length === length); }
  catch { return false; }
});

// Health clients validate the envelope without loading staging encryption or recipient keys.
export const privateCarrier = z.object({ version: z.literal(1), algorithm: z.literal("RSA-OAEP-256+A256GCM"),
  recipientSha256: hash, bindingSha256: hash, wrappedKey: encoded(512), iv: encoded(12, 12),
  ciphertext: encoded(PRIVATE_CARRIER_PLAINTEXT_BYTES), tag: encoded(16, 16) }).strict();
