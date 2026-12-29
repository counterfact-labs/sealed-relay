import { REVIEWED_RELAY_HOSTNAMES, STAGING_RELAY_HOSTNAME } from "../contract/relay-hostnames.ts";
import { RELAY_PORT } from "../contract/messages.ts";
import { createHash, createPublicKey } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";
import { kmsKeyName, kmsKeyVersionName } from "../transport/kms.ts";
import { workloadPolicy, workloadPolicyBytes, type WorkloadPolicy } from "../gatekeeper/trust/policy.ts";
import { hash } from "../gatekeeper/trust/schema.ts";
import { enginePin, matchEngineKeyPolicy } from "../contract/engine.ts";
import { ENGINE_CHANNEL_ADDON_PATH } from "./engine-control.ts";
import { carrierRecipient } from "../transport/private-carrier";
import { tlsDnsName } from "../contract/attestation.ts";

export type ProductionEnginePin = z.infer<typeof enginePin>;

declare const __RELAY_BILLING_PROFILE__: string | undefined;
declare const __RELAY_STAGING_BILLING_ENDPOINT__: string | undefined;

export const billingProfile = z.enum(["production", "staging"]);
export function tlsNamesFor(profile: unknown = "production", hostname: unknown = REVIEWED_RELAY_HOSTNAMES.primary): string[] {
  return billingProfile.parse(profile) === "staging" ? [STAGING_RELAY_HOSTNAME] : [z.enum(Object.values(REVIEWED_RELAY_HOSTNAMES)).parse(hostname)];
}
const productionBillingEndpoint = "https://app.counterfactlabs.com/api/cli/relay-reservations";

/** Only reviewed release inputs choose a console; host settings never supply an address. */
export function billingEndpointFor(profile: unknown = "production", stagingEndpoint?: unknown): string {
  try {
    if (billingProfile.parse(profile) === "production") {
      if (stagingEndpoint !== undefined) throw new Error();
      return productionBillingEndpoint;
    }
    if (typeof stagingEndpoint !== "string") throw new Error();
    const url = new URL(stagingEndpoint), production = new URL(productionBillingEndpoint);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash ||
      url.pathname !== production.pathname || isIP(url.hostname) || url.hostname === "counterfactlabs.com" ||
      url.hostname.endsWith(".counterfactlabs.com") ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(url.hostname) ||
      stagingEndpoint !== `https://${url.hostname}${production.pathname}`) throw new Error();
    return stagingEndpoint;
  } catch { throw new Error("Invalid release billing destination"); }
}

export function compiledBillingEndpoint(): string {
  return billingEndpointFor(typeof __RELAY_BILLING_PROFILE__ === "undefined" ? undefined : __RELAY_BILLING_PROFILE__,
    typeof __RELAY_STAGING_BILLING_ENDPOINT__ === "undefined" ? undefined : __RELAY_STAGING_BILLING_ENDPOINT__);
}

export function matchBillingProfile(actual: unknown, expected: unknown): void {
  if (billingProfile.parse(actual === undefined ? "production" : actual) !== billingProfile.parse(expected === undefined ? "production" : expected))
    throw new Error("Release billing profile differs");
}

export function validateProductionEngine(value: unknown): ProductionEnginePin {
  try { return Object.freeze(enginePin.parse(value)); } catch { throw new Error("Invalid production engine"); }
}

const federationName = z.string().min(1).refine(value => !/[^a-z0-9-]/.test(value));
const federationIdentity = z.object({
  projectNumber: z.string().refine(value => /^[1-9]/.test(value) && !/\D/.test(value)),
  pool: federationName,
  provider: federationName,
});

export function federationAudiences(identity: { projectNumber: string; pool: string; provider: string }) {
  const { projectNumber, pool, provider } = federationIdentity.parse(identity);
  const audience = `//iam.googleapis.com/projects/${projectNumber}/locations/global/workloadIdentityPools/${pool}/providers/${provider}`;
  return { audience, tokenAudience: `https:${audience}` };
}

export function validateFederationAudiences(value: unknown): { audience: string; tokenAudience: string } {
  const pair = z.object({ audience: z.string(), tokenAudience: z.string() }).parse(value);
  const identity = /^\/\/iam\.googleapis\.com\/projects\/([^/]+)\/locations\/global\/workloadIdentityPools\/([^/]+)\/providers\/([^/]+)$/.exec(pair.audience);
  if (!identity) throw new Error("Invalid workload KMS configuration");
  const expected = federationAudiences({ projectNumber: identity[1], pool: identity[2], provider: identity[3] });
  if (pair.audience !== expected.audience || pair.tokenAudience !== expected.tokenAudience) throw new Error("Invalid workload KMS configuration");
  return expected;
}

// Startup and release tooling share these pins; host settings cannot override them.
export const productionStartupConfig = Object.freeze({
  port: RELAY_PORT,
  bundlePath: "/opt/counterfact/bundle/sealed.json",
  enginePath: "/opt/counterfact/bundle/engine-sealed.json",
  modelCredentialSource: Object.freeze({ kind: "file", path: "/opt/counterfact/relay/model-credential.enc" } as const),
  providerAddress: "https://api.anthropic.com",
  billingEndpoint: billingEndpointFor(),
});

// Image staging and inspection use the same destinations that startup reads.
export const productionImageInventory = Object.freeze({
  "runtime.mjs": Object.freeze({ path: "/app/runtime.mjs", uid: 0, gid: 0, mode: 0o444 }),
  "release.pub": Object.freeze({ path: "/app/release.pub", uid: 0, gid: 0, mode: 0o444 }),
  "sealed.json": Object.freeze({ path: productionStartupConfig.bundlePath, uid: 0, gid: 0, mode: 0o444 }),
  "model-credential.enc": Object.freeze({ path: productionStartupConfig.modelCredentialSource.path, uid: 0, gid: 0, mode: 0o444 }),
  "lock-root": Object.freeze({ path: "/app/lock-root", uid: 0, gid: 0, mode: 0o555 }),
});
export const productionImageFiles = Object.freeze(Object.fromEntries(
  Object.entries(productionImageInventory).map(([name, file]) => [name, file.path]),
) as Record<keyof typeof productionImageInventory, string>);
const engineImageInventory = Object.freeze({
  "engine-sealed.json": Object.freeze({ path: productionStartupConfig.enginePath, uid: 0, gid: 0, mode: 0o444 }),
});
// A pinned engine requires the complete public runtime and resource-policy inventory.
export const nativeAssetInventory = Object.freeze({
  "engine-bootstrap.mjs": Object.freeze({ path: "/nodejs/engine-bootstrap.mjs", uid: 0, gid: 0, mode: 0o444 }),
  "engine-channel.node": Object.freeze({ path: ENGINE_CHANNEL_ADDON_PATH, uid: 0, gid: 0, mode: 0o444 }),
  "engine-resources.json": Object.freeze({ path: "/app/engine-resources.json", uid: 0, gid: 0, mode: 0o444 }),
});
export function imageInventory(engine = false): Readonly<Record<string, { path: string; uid: number; gid: number; mode: number }>> {
  return engine ? { ...productionImageInventory, ...engineImageInventory, ...nativeAssetInventory } : productionImageInventory;
}
export const engineImageFile = Object.freeze({ "engine-sealed.json": engineImageInventory["engine-sealed.json"].path });
export function imageFiles(engine = false) {
  return Object.fromEntries(Object.entries(imageInventory(engine)).map(([name, file]) => [name, file.path]));
}
export const productionImagePayloadPaths = Object.freeze(Object.fromEntries(
  Object.entries(productionImageInventory).map(([name, file]) => [name, file.path.slice(1)]),
) as Record<keyof typeof productionImageInventory, string>);
// Version 2 authenticated history predates the bootstrap; it must retain its original inventory.
export const version2ImagePayloadPaths = Object.freeze(Object.fromEntries(
  Object.entries(productionImagePayloadPaths).filter(([name]) => name !== "lock-root"),
));
export const negativeProbeImageInventory = Object.freeze({ "runtime.mjs": productionImageInventory["runtime.mjs"] });
export const engineImagePayloadPaths = Object.freeze(Object.fromEntries(
  Object.entries(engineImageFile).map(([name, path]) => [name, path.slice(1)]),
) as { [Name in keyof typeof engineImageFile]: typeof engineImageFile[Name] extends `/${infer Path}` ? Path : never });
export const negativeProbeImagePayloadPaths = Object.freeze({ "runtime.mjs": productionImagePayloadPaths["runtime.mjs"] });

const nonempty = z.string().refine(value => value.trim().length > 0);
const releaseFacts = z.object({
  schemaVersion: z.literal(1), releaseId: nonempty, relayVersion: nonempty, bundleVersion: nonempty,
  releasePublicKey: z.string().regex(/^-----BEGIN PUBLIC KEY-----\r?\n(?:[A-Za-z0-9+/=]+\r?\n)+-----END PUBLIC KEY-----(?:\r?\n)?$/),
  signingKeySha256: hash, audience: z.string(), tokenAudience: z.string(), bundleKey: nonempty, modelKey: nonempty,
  credentialKeyVersion: nonempty, expectedModelKeyVersion: nonempty, ciphertextSha256: hash,
  workloadPolicy, workloadPolicySha256: hash, trustValuesSha256: hash, billingProfile: billingProfile.optional(),
  tlsNames: z.array(tlsDnsName).length(1).readonly().optional(),
  stagingEvidenceRecipient: carrierRecipient.optional(), stagingNativeAcceptance: z.literal(true).optional(),
  stagingNativePolicySha256: hash.optional(),
  // Release tooling may inspect historical facts; executable startup separately requires this pin.
  engine: enginePin.optional(),
}).strict();
export type ProductionReleaseFacts = Omit<z.infer<typeof releaseFacts>, "workloadPolicy"> & { workloadPolicy: WorkloadPolicy };
// Generated source can be unpublished or unvalidated; only release validation authenticates its policy.
type ProductionReleaseInput = Omit<ProductionReleaseFacts, "workloadPolicy"> & { workloadPolicy: unknown };
type StartupDestinations = {
  bundlePath: string; enginePath: string; modelCredentialPath: string; providerAddress: string; billingEndpoint: string; port: number;
  tlsNames: string[];
};

export function validateWorkloadKeyPair(value: { bundleKey: string; modelKey: string }) {
  const bundleKey = kmsKeyName(value.bundleKey), modelKey = kmsKeyName(value.modelKey);
  if (bundleKey === modelKey) throw new Error("Invalid workload KMS configuration");
  return { bundleKey, modelKey };
}

/** Release tooling supplies resolved resources; startup only authenticates their plain public facts. */
export function validateProductionReleaseFacts(value: unknown): ProductionReleaseFacts {
  const facts = releaseFacts.parse(value);
  if (facts.tlsNames && JSON.stringify(facts.tlsNames) !== JSON.stringify(tlsNamesFor(facts.billingProfile, facts.tlsNames[0])))
    throw new Error("Invalid release TLS names");
  if (facts.stagingNativeAcceptance && !facts.stagingEvidenceRecipient) throw new Error("Staging evidence recipient required");
  if (facts.stagingNativeAcceptance ? !facts.engine || !facts.stagingNativePolicySha256 : facts.stagingNativePolicySha256 !== undefined)
    throw new Error("Staging native resources differ");
  if (facts.stagingEvidenceRecipient && (facts.billingProfile !== "staging" || facts.workloadPolicy.subjects.length !== 1 ||
    facts.workloadPolicy.subjects[0] !== "https://www.googleapis.com/compute/v1/projects/hosted-web-504419/zones/us-central1-a/instances/relay-staging-vm" ||
    facts.workloadPolicy.softwareVersions.length !== 1 || facts.workloadPolicy.softwareVersions[0] !== "261200" ||
    facts.workloadPolicy.hardwareModels.length !== 1 || facts.workloadPolicy.hardwareModels[0] !== "GCP_INTEL_TDX"))
    throw new Error("Staging evidence recipient scope differs");
  if (createHash("sha256").update(workloadPolicyBytes(facts.workloadPolicy)).digest("hex") !== facts.workloadPolicySha256)
    throw new Error("Invalid production release");
  validateFederationAudiences(facts);
  const key = createPublicKey(facts.releasePublicKey);
  if (key.asymmetricKeyType !== "ed25519" || key.export({ type: "spki", format: "pem" }).toString() !== facts.releasePublicKey ||
    createHash("sha256").update(key.export({ type: "spki", format: "der" })).digest("hex") !== facts.signingKeySha256) throw new Error("Invalid production release");
  validateWorkloadKeyPair(facts);
  if (facts.engine) matchEngineKeyPolicy(facts.engine.keyPolicy, facts);
  // The KMS owner validates the version name; this only ties it to the reviewed model key.
  try { kmsKeyVersionName(facts.credentialKeyVersion); } catch { throw new Error("Invalid production release"); }
  if (facts.credentialKeyVersion !== facts.expectedModelKeyVersion ||
    !facts.credentialKeyVersion.startsWith(`${facts.modelKey}/cryptoKeyVersions/`)) throw new Error("Invalid production release");
  return facts;
}

export function validateProductionRelease(value: unknown): ProductionReleaseFacts & StartupDestinations {
  return withProductionStartupConfig(validateProductionReleaseFacts(value));
}

// Entry modules can carry staging pins without build defines; resolve their address when startup reads it.
export function withProductionStartupConfig<T extends ProductionReleaseInput>(facts: T): T & StartupDestinations {
  const profile = facts.billingProfile;
  return {
    ...facts, bundlePath: productionStartupConfig.bundlePath,
    tlsNames: [...(facts.tlsNames ?? tlsNamesFor(profile))],
    enginePath: productionStartupConfig.enginePath,
    modelCredentialPath: productionStartupConfig.modelCredentialSource.path,
    providerAddress: productionStartupConfig.providerAddress,
    get billingEndpoint() {
      return profile === "staging" ? billingEndpointFor("staging", compiledBillingEndpoint()) : billingEndpointFor(profile);
    },
    port: productionStartupConfig.port,
  };
}
