import { z } from "zod";
import { callRefusalReason } from "@counterfact-labs/analysis-core/contracts/call-refusal";
import { privateCarrier } from "./private-carrier";
import { analysisRelease } from "./engine";
import { executionRequest } from "@counterfact-labs/analysis-core/contracts/execution-request";
import { PLANNED_INPUT_BYTES } from "@counterfact-labs/analysis-core/requests/planned-limits";
import { compactJwtPattern, hexChallenge, MAX_ATTESTATION_BYTES, tlsDnsName } from "./attestation.ts";
export { RELAY_HEALTH_AUDIENCE, RELAY_TLS_EXPORTER_LABEL } from "./relay-binding-constants.ts";

export { PRODUCTION_EVIDENCE_VERSION, RELAY_CHANNEL_AUDIENCE, RELAY_PORT, RELAY_URL, RELAY_HEALTH_PATH, RELAY_HEALTH_URL,
  TLS_IDENTITY_AUDIENCE,
  GOOGLE_ATTESTATION_ISSUER, MAX_ATTESTATION_BYTES, attestationChallenge, productionEvidence, evidenceBinding,
  googleAttestationClaims, observedAttestationClaims, probeAttestationClaims, attestationClaims } from "./attestation.ts";
export type { ProductionEvidence, AttestationClaims } from "./attestation.ts";

/**
 * The messages that cross between the customer's machine and the sealed relay. This module is the only owner of
 * their analysis shape: the relay, the gatekeeper and the bundle tooling import these schemas and never redefine them.
 * Public identity schemas are owned by attestation.ts and re-exported here for existing consumers.
 * Design: docs/design/sealed-model-relay.md and docs/design/relay-contract.md.
 */

/** The wire adds routing identity to the core's data-only execution envelope. */
export const relayRequest = executionRequest.extend({
  bundleVersion: z.string().min(1).max(128),
  reservationId: z.string().min(1).max(128),
  reservationToken: z.string().min(1).max(256),
  /** Stable paid-call identity; required by the production delivery transport. */
  callId: z.uuid(),
  /** Fresh per call, echoed in the answer, so an answer cannot be replayed into another call. */
  nonce: z.string().min(16).max(256),
  template: z.string().min(1).max(128),
  answerFormat: z.string().min(1).max(128),
  limits: executionRequest.shape.limits.unwrap().extend({ maxTokens: z.number().int().positive().safe().max(64_000).optional() }).optional(),
}).strict();
export type RelayRequest = z.infer<typeof relayRequest>;

export const relayUsage = z.object({
  inputTokens: z.number().int().nonnegative().safe(),
  outputTokens: z.number().int().nonnegative().safe(),
  cacheReadTokens: z.number().int().nonnegative().safe(),
  cacheWriteTokens: z.number().int().nonnegative().safe(),
  cacheWrite5mTokens: z.number().int().nonnegative().safe().optional(),
  cacheWrite1hTokens: z.number().int().nonnegative().safe().optional(),
}).strict();
export type RelayUsage = z.infer<typeof relayUsage>;

export const relayAnswer = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    nonce: z.string().max(256),
    /** Validated against the shared format; local parsing applies defaults, fallbacks and cleanup. */
    answer: z.unknown(),
    usage: relayUsage,
    /** True when the answer quoted our instruction text and the relay removed it. */
    redacted: z.boolean(),
  }).strict(),
  z.object({
    ok: z.literal(false),
    nonce: z.string().max(256),
    refusalReason: callRefusalReason.optional(),
    code: z.enum(["bad_request", "unknown_template", "bundle_version", "reservation", "model_failed", "model_declined", "model_answer_invalid", "relay_frame_too_large", "leak_refused", "call_in_progress", "call_status", "busy"]),
  }).strict(),
]);
export type RelayAnswer = z.infer<typeof relayAnswer>;

export { RELAY_MAX_FRAME_BYTES } from "@counterfact-labs/analysis-core/requests/planned-limits";

export const deliveryConfirmation = z.object({
  callId: z.uuid(), attemptId: z.uuid(), connectionId: z.uuid(),
  challenge: hexChallenge,
}).strict();
export type DeliveryConfirmation = z.infer<typeof deliveryConfirmation>;

/** The challenge is released with the complete answer, never in headers or a separate preliminary frame. */
export const relayAnswerFrame = z.object({
  answer: relayAnswer,
  delivery: z.object({ confirmation: deliveryConfirmation, deadlineMs: z.number().int().positive().safe() }).strict().optional(),
}).strict().refine(frame => frame.answer.ok === (frame.delivery !== undefined));

export const deliveryReceipt = z.object({ receiptId: z.uuid() }).strict();
export type DeliveryReceipt = z.infer<typeof deliveryReceipt>;

// This is the count-only server boundary; it never accepts arbitrary diagnostics or request content.
const billingId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/);
const billingScope = { actionId: z.uuid(), reservationId: z.uuid(), reservationToken: z.string().min(1).max(256), callId: z.uuid() };
const inputCount = z.number().int().nonnegative().max(200_000);
const outputCount = z.number().int().nonnegative().max(64_000);
/** A reservation lookup establishes the owner without reserving spend or contacting the model provider. */
export const reservationCheck = z.object({ action: z.literal("check"), ...billingScope }).strict();
export const disabledProbeReport = reservationCheck.omit({ action: true }).extend({ attemptId: z.uuid() });
export const disabledProbeIdentity = disabledProbeReport.omit({ actionId: true, reservationToken: true });
export const disabledProbeProvenanceRequest = disabledProbeReport.extend({
  action: z.literal("disabled-probe-provenance"), releaseId: z.string().min(1).max(256),
});
export const disabledProbeProvenance = disabledProbeIdentity.extend({ synthetic: z.literal(true),
  releaseId: disabledProbeProvenanceRequest.shape.releaseId,
  reservationsEnabled: z.literal(false), authorizationsEnabled: z.literal(false),
});
export const DISABLED_PROBE_RECEIPTS_PATH = "/disabled-probe/receipts";
export const disabledProbeReceiptRequest = z.strictObject({ version: z.literal(1), nonce: hexChallenge,
  action: z.enum(["usage", "delivery"]), report: disabledProbeReport });
export const disabledProbeReceiptResponse = disabledProbeIdentity.extend({ version: z.literal(1),
  nonce: hexChallenge, action: disabledProbeReceiptRequest.shape.action, actionId: z.uuid(), receiptId: z.uuid(),
});
export const reservationIdentity = z.object({ clientId: z.string().min(1).max(128) }).strict();
export const callCounts = z.object({ inputBytes: z.number().int().positive().max(PLANNED_INPUT_BYTES),
  inputTokens: inputCount.positive(), maxOutputTokens: outputCount.positive() }).strict();
export const authorizationRequest = z.object({ action: z.literal("authorize"), ...billingScope,
  routeId: billingId, templateId: billingId, answerFormatId: billingId, model: billingId, ...callCounts.shape }).strict();
export const callAuthorization = z.object({ attemptId: z.uuid(), model: billingId, role: z.enum(["required", "optional"]),
  /** Stable opaque owner supplied only by the authenticated authorization service. */
  clientId: reservationIdentity.shape.clientId,
  deadline: z.iso.datetime(), countLimits: z.object({ maxInputBytes: z.number().int().positive().max(PLANNED_INPUT_BYTES),
    maxInputTokens: inputCount.positive(), maxOutputTokens: outputCount.positive() }).strict() }).strict();
export type CallAuthorization = z.infer<typeof callAuthorization>;
export const providerUsage = z.object({ kind: z.enum(["actual", "estimated", "unpaid"]),
  outcome: z.enum(["success", "unknown", "retryable_failure", "terminal_provider_failure", "schema_refusal", "leak_refusal"]),
  inputTokens: inputCount, outputTokens: outputCount, cacheReadTokens: inputCount, cacheWriteTokens: inputCount,
  cacheWrite5mTokens: inputCount.optional(), cacheWrite1hTokens: inputCount.optional() }).strict();
export type ProviderUsage = z.infer<typeof providerUsage>;
export const serviceTiming = z.object({ kind: z.enum(["relay", "provider"]), startedAt: z.number().int().nonnegative().safe(),
  endedAt: z.number().int().nonnegative().safe() }).strict().refine(timing => timing.endedAt >= timing.startedAt);
export const usageReport = z.object({ action: z.literal("usage"), ...billingScope, attemptId: z.uuid(),
  usage: providerUsage, timing: z.array(serviceTiming).max(2) }).strict();
export const deliveryReport = z.object({ action: z.literal("delivery"), ...billingScope, attemptId: z.uuid(),
  delivery: z.discriminatedUnion("status", [
    z.object({ status: z.literal("confirmed"), confirmation: deliveryConfirmation.extend({
      challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    }) }).strict(),
    z.object({ status: z.enum(["unknown", "failed"]) }).strict(),
  ]) }).strict();
export const tlsIdentityRecord = z.object({
  version: z.literal(1), hostname: tlsDnsName,
  certificate: z.string().max(16 * 1024).regex(/^-----BEGIN CERTIFICATE-----\r?\n(?:[A-Za-z0-9+/=]+\r?\n)+-----END CERTIFICATE-----(?:\r?\n)?$/),
  token: z.string().max(MAX_ATTESTATION_BYTES).regex(compactJwtPattern),
}).strict();
export type TlsIdentityRecord = z.infer<typeof tlsIdentityRecord>;
export const tlsIdentityAction = tlsIdentityRecord.omit({ version: true }).extend({ action: z.literal("tls-identity") }).strict();
export type TlsIdentityAction = z.infer<typeof tlsIdentityAction>;
export const reservationAction = z.discriminatedUnion("action", [reservationCheck, authorizationRequest, usageReport, deliveryReport,
  disabledProbeProvenanceRequest, tlsIdentityAction]);
export type ReservationAction = z.infer<typeof reservationAction>;

export const RELAY_HEALTH_VERSION = 2;
export const RELAY_HEALTH_MAX_REQUEST_BYTES = 1024;

/** Billing supplies a fresh random challenge; this route accepts no analysis data. */
export const relayHealthRequest = z.object({
  version: z.literal(RELAY_HEALTH_VERSION),
  challenge: hexChallenge,
  /** Requests a fourth signed nonce derived by the server from this request's TLS socket. */
  channelBound: z.literal(true).optional(),
  /** Only a reviewed staging image can return a recipient-encrypted token carrier. */
  stagingCarrier: z.literal(true).optional(),
}).strict();
export type RelayHealthRequest = z.infer<typeof relayHealthRequest>;

export const relayHealthRelease = z.object({
  releaseId: z.string().min(1).max(128),
  relayVersion: z.string().min(1).max(128),
  bundleVersion: z.string().min(1).max(128),
  workloadPolicySha256: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();
export type RelayHealthRelease = z.infer<typeof relayHealthRelease>;

export const relayHealthFilesystem = z.object({
  readOnlyRootFilesystem: z.boolean(),
  tmpFilesystemType: z.string().min(1).max(128).regex(/^[a-zA-Z0-9._-]+$/),
}).strict();
export type RelayHealthFilesystem = z.infer<typeof relayHealthFilesystem>;

export const relayHealthResponse = z.discriminatedUnion("ok", [
  z.object({
    version: z.literal(RELAY_HEALTH_VERSION),
    ok: z.literal(true),
    bootId: z.uuid(),
    challenge: hexChallenge,
    release: relayHealthRelease,
    filesystem: relayHealthFilesystem,
    /** The evidence owner authenticates the audience and all three nonces before release. */
    evidence: z.string().max(32 * 1024).regex(compactJwtPattern),
    stagingCarrier: privateCarrier.optional(),
    stagingNativeReportSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  }).strict(),
  z.object({
    version: z.literal(RELAY_HEALTH_VERSION),
    ok: z.literal(false),
    code: z.enum(["bad_request", "unavailable"]),
  }).strict(),
]);
export type RelayHealthResponse = z.infer<typeof relayHealthResponse>;

const assetMetadata = z.object({
  /** HMAC-SHA256 keyed by a secret stored only in the encrypted payload. */
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.number().int().nonnegative(),
}).strict();

export const bundleMetadata = z.object({
  analysis: analysisRelease.optional(),
  templates: z.record(z.string().min(1), assetMetadata.extend({
    role: z.enum(["required", "optional"]),
    answerFormats: z.array(z.string().min(1)).min(1),
  }).strict()),
  includes: z.record(z.string().min(1), assetMetadata.extend({
    expandedSize: z.number().int().nonnegative(),
    expandedFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  }).strict()),
  descriptions: z.record(z.string().min(1), assetMetadata),
  headlinePlan: assetMetadata.extend({ inputOverheadBytes: z.number().int().nonnegative(), evidenceCopies: z.number().int().nonnegative(),
    resultVersion: z.number().int().positive().optional() }).strict().optional(),
}).strict();
export type BundleMetadata = z.infer<typeof bundleMetadata>;

/** The sealed instruction bundle as shipped with the CLI. Only the relay can open `sealed`. */
export const sealedBundle = z.object({
  version: z.string().min(1),
  /** The relay versions able to open this bundle. */
  relayVersions: z.array(z.string().min(1)).min(1),
  /** Template names and answer formats are public; the wording is not (design section 9). */
  templates: z.array(z.string().min(1)),
  answerFormats: z.array(z.string().min(1)),
  metadata: bundleMetadata,
  /** AES-256-GCM over the serialised registry and private fingerprint key, base64. */
  sealed: z.string().min(1),
  iv: z.string().min(1),
  /** The data key, wrapped by the key service so it is released only to an attested relay image. */
  wrappedKey: z.string().min(1),
  /** Ed25519 signature by our release key over every field above, base64. */
  signature: z.string().min(1),
}).strict();
export type SealedBundle = z.infer<typeof sealedBundle>;
