import { z } from "zod";
import { allowsRuntimeOverrides, checkRuntimeEnvironment } from "./runtime-environment.ts";
import { REVIEWED_RELAY_HOSTNAMES } from "./relay-hostnames.ts";
export { TLS_IDENTITY_AUDIENCE } from "./relay-binding-constants.ts";

// Identity contracts stay independent of analysis requests so probes cannot load private rules.
export const compactJwtPattern = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
export const hexChallenge = z.string().length(64).regex(/^[0-9a-f]+$/);
export const tlsDnsName = z.string().max(253).regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/)
  .refine(value => value === value.trim());

export const PRODUCTION_EVIDENCE_VERSION = 1;
export const RELAY_CHANNEL_AUDIENCE = "https://relay.counterfactlabs.com";
// Passthrough forwarding keeps the non-root workload's listener port unchanged.
export const RELAY_PORT = 8443;
export const RELAY_URL = `https://${REVIEWED_RELAY_HOSTNAMES.primary}:${RELAY_PORT}`;
export const RELAY_HEALTH_PATH = "/health";
export const RELAY_HEALTH_URL = `${RELAY_URL}${RELAY_HEALTH_PATH}`;
export const GOOGLE_ATTESTATION_ISSUER = "https://confidentialcomputing.googleapis.com";
export const MAX_ATTESTATION_BYTES = 32 * 1024;

export const attestationChallenge = z.object({
  version: z.literal(PRODUCTION_EVIDENCE_VERSION),
  challenge: hexChallenge,
}).strict();

export const productionEvidence = z.object({
  version: z.literal(PRODUCTION_EVIDENCE_VERSION),
  token: z.string().max(MAX_ATTESTATION_BYTES).regex(compactJwtPattern),
}).strict();
export type ProductionEvidence = z.infer<typeof productionEvidence>;

/** Google's launcher accepts up to six caller nonces, each at most 74 characters. */
export const evidenceBinding = z.object({
  audience: z.string().min(1).max(256).regex(/^[A-Za-z0-9:/._-]+$/),
  nonces: z.array(z.string().min(1).max(74).regex(/^[A-Za-z0-9_:-]+$/)).min(1).max(6),
}).strict();

/** Native claims are interpreted only after the PKI chain and token signature are authenticated. */
export const googleAttestationClaims = z.object({
  iss: z.literal(GOOGLE_ATTESTATION_ISSUER),
  aud: z.string(),
  sub: z.string(),
  iat: z.number().int(),
  nbf: z.number().int(),
  exp: z.number().int(),
  eat_nonce: z.union([z.string(), z.array(z.string()).min(1).max(6)]),
  secboot: z.literal(true),
  dbgstat: z.literal("disabled-since-boot"),
  oemid: z.literal(11129),
  hwmodel: z.string(),
  swname: z.literal("CONFIDENTIAL_SPACE"),
  swversion: z.array(z.string()).length(1),
  google_service_accounts: z.array(z.string()).min(1),
  development: z.never().optional(),
  identity: z.never().optional(),
  submods: z.object({
    confidential_space: z.object({
      support_attributes: z.array(z.string()),
      monitoring_enabled: z.object({ memory: z.literal(false) }).passthrough(),
    }).passthrough(),
    container: z.object({
      image_digest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
      image_signatures: z.array(z.object({
        key_id: z.string(), signature: z.string().min(1),
        signature_algorithm: z.literal("RSASSA_PSS_SHA256"),
      }).passthrough()).min(1),
      // Google omits override claims when nothing was overridden; only the owned clock rollback setting is allowed.
      cmd_override: z.array(z.unknown()).length(0).optional(),
      env_override: z.record(z.string(), z.string()).refine(allowsRuntimeOverrides).optional(),
      // Real tokens list the container's own environment; the relay's start-up rule decides which settings are allowed.
      env: z.record(z.string(), z.string()).refine(env => {
        try { checkRuntimeEnvironment(env); return true; } catch { return false; }
      }),
    }).passthrough(),
  }).passthrough(),
}).passthrough();

/** Authenticated observations describe a refused workload without granting it an admitted identity. */
export const observedAttestationClaims = googleAttestationClaims.extend({
  dbgstat: z.string(),
  submods: googleAttestationClaims.shape.submods.extend({
    container: googleAttestationClaims.shape.submods.shape.container.extend({
      image_signatures: z.array(googleAttestationClaims.shape.submods.shape.container.shape.image_signatures.element),
      cmd_override: z.array(z.unknown()).optional(),
      env_override: z.record(z.string(), z.unknown()).optional(),
    }),
  }),
});

// Intel TDX omits these arrays for unsigned/debug images; only probes may read absence as "none".
export const probeAttestationClaims = observedAttestationClaims.extend({
  submods: observedAttestationClaims.shape.submods.extend({
    confidential_space: observedAttestationClaims.shape.submods.shape.confidential_space.extend({
      support_attributes: observedAttestationClaims.shape.submods.shape.confidential_space.shape.support_attributes.default([]),
    }),
    container: observedAttestationClaims.shape.submods.shape.container.extend({
      image_signatures: observedAttestationClaims.shape.submods.shape.container.shape.image_signatures.default([]),
    }),
  }),
});

/**
 * Local development claims. These cannot establish production identity; production uses native Google claims.
 */
export const attestationClaims = z.object({
  iss: z.string().url(),
  /** The relay image's digest. Must be one we published. */
  imageDigest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  /** Hash of the relay's channel public key, so the token is bound to this connection. */
  channelKeyHash: z.string().regex(/^[0-9a-f]{64}$/),
  exp: z.number().int(),
  iat: z.number().int(),
}).passthrough();
export type AttestationClaims = z.infer<typeof attestationClaims>;
