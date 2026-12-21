import { constants, createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, privateDecrypt, publicEncrypt, randomBytes } from "node:crypto";
import { z } from "zod";
import { evidenceBinding } from "../contract/attestation";
import { PRIVATE_CARRIER_PLAINTEXT_BYTES, privateCarrier } from "../contract/private-carrier";
import { decodeBase64url } from "./base64url";

const sha256 = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const hash = z.string().regex(/^[a-f0-9]{64}$/);
type Binding = { audience: string; nonces: readonly string[] };

export const carrierRecipient = z.object({ publicKey: z.string().max(2048), sha256: hash }).strict().refine(value => {
  try {
    if (!value.publicKey.startsWith("-----BEGIN PUBLIC KEY-----\n")) return false;
    const key = createPublicKey(value.publicKey), size = key.asymmetricKeyDetails?.modulusLength;
    return key.asymmetricKeyType === "rsa" && (size === 3072 || size === 4096) && key.asymmetricKeyDetails?.publicExponent === 65537n &&
      key.export({ type: "spki", format: "pem" }).toString() === value.publicKey &&
      sha256(key.export({ type: "spki", format: "der" })) === value.sha256;
  } catch { return false; }
});
export type CarrierRecipient = z.infer<typeof carrierRecipient>;
export function carrierRecipientFor(publicKey: string): CarrierRecipient {
  try {
    return carrierRecipient.parse({ publicKey, sha256: sha256(createPublicKey(publicKey).export({ type: "spki", format: "der" })) });
  } catch { throw new Error("Private carrier refused"); }
}

type Carrier = z.infer<typeof privateCarrier>;
const header = (recipient: CarrierRecipient, binding: Binding) => ({ version: 1 as const, algorithm: "RSA-OAEP-256+A256GCM" as const,
  recipientSha256: recipient.sha256, bindingSha256: sha256(JSON.stringify(evidenceBinding.parse(binding))) });
const associatedData = (value: Pick<Carrier, "version" | "algorithm" | "recipientSha256" | "bindingSha256">) =>
  Buffer.from(JSON.stringify({ version: value.version, algorithm: value.algorithm, recipientSha256: value.recipientSha256, bindingSha256: value.bindingSha256 }));

/** Only the reviewed recipient can recover the pair; both encryption layers authenticate its challenge. */
export function sealPrivateCarrier(plaintext: Uint8Array, recipientInput: CarrierRecipient, binding: Binding): Carrier {
  const key = randomBytes(32);
  try {
    const recipient = carrierRecipient.parse(recipientInput);
    if (!plaintext.byteLength || plaintext.byteLength > PRIVATE_CARRIER_PLAINTEXT_BYTES) throw new Error();
    const base = header(recipient, binding), aad = associatedData(base), iv = randomBytes(12);
    const wrappedKey = publicEncrypt({ key: recipient.publicKey, oaepHash: "sha256", oaepLabel: aad, padding: constants.RSA_PKCS1_OAEP_PADDING }, key);
    const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 }); cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return privateCarrier.parse({ ...base, wrappedKey: wrappedKey.toString("base64url"), iv: iv.toString("base64url"),
      ciphertext: ciphertext.toString("base64url"), tag: cipher.getAuthTag().toString("base64url") });
  } catch { throw new Error("Private carrier refused"); }
  finally { key.fill(0); }
}

export function openPrivateCarrier(value: unknown, privateKeyPem: string, recipientInput: CarrierRecipient, binding: Binding): Buffer {
  let key: Buffer | undefined;
  try {
    const recipient = carrierRecipient.parse(recipientInput), envelope = privateCarrier.parse(value), privateKey = createPrivateKey(privateKeyPem);
    if (carrierRecipientFor(createPublicKey(privateKey).export({ type: "spki", format: "pem" }).toString()).sha256 !== recipient.sha256 ||
      envelope.recipientSha256 !== recipient.sha256 || envelope.bindingSha256 !== header(recipient, binding).bindingSha256) throw new Error();
    const aad = associatedData(envelope);
    key = privateDecrypt({ key: privateKey, oaepHash: "sha256", oaepLabel: aad, padding: constants.RSA_PKCS1_OAEP_PADDING }, decodeBase64url(envelope.wrappedKey));
    if (key.length !== 32) throw new Error();
    const decipher = createDecipheriv("aes-256-gcm", key, decodeBase64url(envelope.iv), { authTagLength: 16 });
    decipher.setAAD(aad); decipher.setAuthTag(decodeBase64url(envelope.tag));
    return Buffer.concat([decipher.update(decodeBase64url(envelope.ciphertext)), decipher.final()]);
  } catch { throw new Error("Private carrier refused"); }
  finally { key?.fill(0); }
}
