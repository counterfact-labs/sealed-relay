import { constants, verify, X509Certificate } from "node:crypto";
import { z } from "zod";
import { GOOGLE_ATTESTATION_ISSUER, MAX_ATTESTATION_BYTES, PRODUCTION_EVIDENCE_VERSION,
  evidenceBinding, googleAttestationClaims, observedAttestationClaims, probeAttestationClaims, productionEvidence } from "../contract/attestation.ts";
import { decodeBase64url } from "../transport/base64url.ts";
import { isApprovedHardware } from "./trust/hardware.ts";
import { AttestationError } from "./attestation.ts";
import { validateCertificatePath } from "./certificate-path.ts";
import { validateProductionTrust, validateWorkloadPolicy, type ProductionTrust, type WorkloadPolicy } from "./trust/policy.ts";
import { channelEvidenceBinding, type ChannelBinding, type EvidenceBinding } from "./channel-binding.ts";
export { channelEvidenceBinding, type ChannelBinding, type EvidenceBinding } from "./channel-binding.ts";
export type { ProductionTrust, WorkloadPolicy } from "./trust/policy.ts";

/** A published client needs every trust constraint configured before it can connect to production. */
export function assertProductionTrustConfigured(value: unknown): asserts value is ProductionTrust {
  try {
    validateProductionTrust(value);
  } catch { throw new Error("Production trust is not configured for a CLI release."); }
}

export type VerifiedProductionAttestation = { iss: string; imageDigest: string; iat: number; exp: number };
export type ObservedAttestation = { claims: z.infer<typeof observedAttestationClaims> };

// Google adds LATEST only while an image is the newest release, so it may appear or disappear without the image changing.
export const ALLOWED_CONFIDENTIAL_SPACE_SUPPORT_ATTRIBUTES: readonly string[] = Object.freeze(["STABLE", "USABLE", "LATEST"]);

export function hasSupportedConfidentialSpaceAttributes(attributes: readonly string[]): boolean {
  return attributes.includes("STABLE") && attributes.includes("USABLE") &&
    attributes.every(attribute => ALLOWED_CONFIDENTIAL_SPACE_SUPPORT_ATTRIBUTES.includes(attribute)) &&
    new Set(attributes).size === attributes.length;
}

const ISSUER_CLOCK_SKEW_SECONDS = 60;

const headerSchema = z.object({
  alg: z.literal("RS256"), typ: z.literal("JWT").optional(), kid: z.string().max(256).optional(),
  x5c: z.array(z.string().min(1).max(8192)).min(1).max(5),
}).strict();


/** The caller's binding comes from the channel/health/action owner, never from the token being verified. */
export async function verifyProductionEvidence(token: string, binding: EvidenceBinding, trust: ProductionTrust,
  now = Math.floor(Date.now() / 1000)): Promise<VerifiedProductionAttestation> {
  let validated: ProductionTrust;
  try { validated = validateProductionTrust(trust); }
  catch { throw new AttestationError("Malformed production attestation evidence"); }
  const verified = await verifyEvidence(token, binding, validated, now);
  if (!validated.imageDigests.includes(verified.imageDigest)) throw new AttestationError("Invalid production attestation claims or binding");
  return verified;
}

export async function verifyWorkloadEvidence(token: string, binding: EvidenceBinding, policy: WorkloadPolicy,
  now = Math.floor(Date.now() / 1000)): Promise<VerifiedProductionAttestation> {
  let validated: WorkloadPolicy;
  try { validated = validateWorkloadPolicy(policy); }
  catch { throw new AttestationError("Malformed production attestation evidence"); }
  return verifyEvidence(token, binding, validated, now);
}

/** Bootstrap may bound this candidate before verification; it is never an authenticated time sample. */
export function unverifiedEvidenceIssueTime(token: string): number {
  try {
    productionEvidence.parse({ version: PRODUCTION_EVIDENCE_VERSION, token });
    const candidate: unknown = JSON.parse(decodeBase64url(token.split(".")[1]).toString("utf8"));
    const iat = (candidate as { iat?: unknown } | null)?.iat;
    if (typeof iat !== "number" || !Number.isSafeInteger(iat) || !Number.isSafeInteger(iat * 1000)) throw new Error();
    return iat;
  } catch { throw new AttestationError("Malformed production attestation evidence"); }
}

async function authenticate(token: string, binding: EvidenceBinding, roots: readonly string[], now: number): Promise<Buffer> {
  try {
    productionEvidence.parse({ version: PRODUCTION_EVIDENCE_VERSION, token });
    if (!Number.isSafeInteger(now)) throw new Error();
    evidenceBinding.parse(binding);
    const [encodedHeader, encodedPayload, signature] = token.split(".");
    const header = headerSchema.parse(JSON.parse(decodeBase64url(encodedHeader).toString("utf8")));
    const payload = decodeBase64url(encodedPayload);
    const chain = header.x5c.map(encoded => {
      const der = Buffer.from(encoded, "base64");
      if (der.toString("base64") !== encoded) throw new Error();
      const cert = new X509Certificate(der);
      if (!cert.raw.equals(der)) throw new Error();
      return cert;
    });
    const key = await validateCertificatePath(chain, roots, now);
    if (!verify("RSA-SHA256", Buffer.from(`${encodedHeader}.${encodedPayload}`),
      { key, padding: constants.RSA_PKCS1_PADDING }, decodeBase64url(signature))) {
      throw new AttestationError("Invalid production attestation signature");
    }
    return payload;
  } catch (error) {
    if (error instanceof AttestationError) throw error;
    throw new AttestationError("Malformed production attestation evidence");
  }
}

function validateClaimsBinding(claims: Pick<ObservedAttestation["claims"], "aud" | "eat_nonce" | "iat" | "nbf" | "exp">,
  binding: EvidenceBinding, now: number): void {
  // The challenge bounds freshness; issuer clock drift gets a small allowance without extending expiry.
  if (claims.exp <= now || claims.iat > now + ISSUER_CLOCK_SKEW_SECONDS ||
    claims.nbf > now + ISSUER_CLOCK_SKEW_SECONDS || claims.exp <= claims.iat) throw new Error();
  const nonces = typeof claims.eat_nonce === "string" ? [claims.eat_nonce] : claims.eat_nonce;
  if (claims.aud !== binding.audience || nonces.length !== binding.nonces.length ||
    nonces.some((nonce, index) => nonce !== binding.nonces[index])) throw new Error();
}

/** An additional validation gate; parser transformations never change the authenticated observation. */
export type ObservedClaimsSchema = { parse(value: unknown): ObservedAttestation["claims"] };

/**
 * Reviewed roots authenticate probe facts; this result cannot substitute for workload admission.
 * Only the contract owner's probe shape may relax missing signature/support arrays. Caller schemas
 * can impose stricter validation, but freshness, binding, issuer and all other claim rules stay fixed.
 */
export async function observeGoogleEvidence(token: string, binding: EvidenceBinding, roots: readonly string[],
  now = Math.floor(Date.now() / 1000), claimsSchema: ObservedClaimsSchema = observedAttestationClaims): Promise<ObservedAttestation> {
  const payload = await authenticate(token, binding, roots, now);
  try {
    const rawClaims: unknown = JSON.parse(payload.toString("utf8"));
    const claims = probeAttestationClaims.parse(rawClaims);
    validateClaimsBinding(claims, binding, now);
    // Isolate even passthrough fields from caller mutation and discard any rewritten parser output.
    claimsSchema.parse(structuredClone(rawClaims));
    return { claims };
  } catch {
    throw new AttestationError("Invalid production attestation claims or binding");
  }
}

/** TEST-only observation for the disposable sandbox's local P-256 signer; never used for admission. */
export async function observeD2GoogleEvidence(token: string, binding: EvidenceBinding, roots: readonly string[], now: number) {
  const payload = await authenticate(token, binding, roots, now);
  const container = googleAttestationClaims.shape.submods.shape.container;
  const space = googleAttestationClaims.shape.submods.shape.confidential_space;
  const schema = googleAttestationClaims.extend({ submods: googleAttestationClaims.shape.submods.extend({
    confidential_space: space.extend({ support_attributes: space.shape.support_attributes.refine(hasSupportedConfidentialSpaceAttributes) }),
    container: container.extend({
      image_signatures: z.array(container.shape.image_signatures.element.extend({ signature_algorithm: z.literal("ECDSA_P256_SHA256") })).min(1),
      env_override: z.record(z.string(), z.string()).refine(value => Object.keys(value).length === 0).optional(),
    }),
  }) });
  const claims = schema.parse(JSON.parse(payload.toString("utf8")));
  validateClaimsBinding(claims, binding, now);
  return { claims };
}

async function verifyEvidence(token: string, binding: EvidenceBinding, trust: WorkloadPolicy,
  now = Math.floor(Date.now() / 1000)): Promise<VerifiedProductionAttestation> {
  const payload = await authenticate(token, binding, trust.roots, now);
  try {
    // Claims cannot influence trust selection or the internal identity before authentication above.
    const claims = googleAttestationClaims.parse(JSON.parse(payload.toString("utf8")));
    validateClaimsBinding(claims, binding, now);
    const { container, confidential_space: space } = claims.submods;
    if (!trust.softwareVersions.includes(claims.swversion[0]) ||
      !isApprovedHardware(claims.hwmodel, trust.hardwareModels) || !trust.subjects.includes(claims.sub) ||
      claims.google_service_accounts.some(account => !trust.serviceAccounts.includes(account)) ||
      !hasSupportedConfidentialSpaceAttributes(space.support_attributes)) throw new Error();
    if (!container.image_signatures.some(signature => trust.imageSigningKeyIds.includes(signature.key_id)) ||
      container.image_signatures.some(signature => Buffer.from(signature.signature, "base64").toString("base64") !== signature.signature)) throw new Error();
    return { iss: GOOGLE_ATTESTATION_ISSUER, imageDigest: container.image_digest, iat: claims.iat, exp: claims.exp };
  } catch {
    throw new AttestationError("Invalid production attestation claims or binding");
  }
}

export async function verifyProductionAttestation(evidence: unknown, binding: ChannelBinding,
  trust: ProductionTrust, now = Math.floor(Date.now() / 1000)): Promise<VerifiedProductionAttestation> {
  return verifyProductionEvidence(evidenceToken(evidence), channelEvidenceBinding(binding), trust, now);
}

export async function verifyWorkloadAttestation(evidence: unknown, binding: ChannelBinding,
  policy: WorkloadPolicy, now = Math.floor(Date.now() / 1000)): Promise<VerifiedProductionAttestation> {
  return verifyWorkloadEvidence(evidenceToken(evidence), channelEvidenceBinding(binding), policy, now);
}

function evidenceToken(evidence: unknown): string {
  const parsed = productionEvidence.safeParse(evidence);
  if (!parsed.success || parsed.data.token.length > MAX_ATTESTATION_BYTES) throw new AttestationError("Malformed production attestation evidence");
  return parsed.data.token;
}
