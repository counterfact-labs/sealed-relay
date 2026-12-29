import { relayConcurrency } from "../../contract/relay-concurrency";
import { enginePin, matchEngineKeyPolicy, type EnginePin } from "../../contract/engine";
import { createHash } from "node:crypto";
import { z } from "zod";
import { clientTrackedQuota } from "../../contract/relay-tracked-quota";
import type { WorkloadPolicy } from "./policy";
import { hash } from "./schema";
import { nativeAssetInventory, engineImagePayloadPaths, productionImagePayloadPaths, version2ImagePayloadPaths, productionStartupConfig } from "../../relay/production-config";
import { kmsKeyVersionName } from "../../transport/kms";
import { runtimeIdentities } from "../../contract/runtime-environment";
import { cloudDestination } from "./cloud-destination.ts";

export { hash } from "./schema";
export { cloudDestination } from "./cloud-destination.ts";
export const reviewedReference = z.object({ path: z.string().min(1).max(4096).regex(/^[^\r\n\0]+$/), sha256: hash }).strict();
export const digest = z.string().regex(/^sha256:[0-9a-f]{64}$/);
export const captureImageComposition = z.literal("per-call-capture");
export const rehearsalDestination = Object.freeze({ project: "counterfactlabs-relay-test",
  projectNumber: "36123173099", organization: "931529706853" } as const);
export const rehearsalProject = rehearsalDestination.project;
export const releaseDestination = z.enum(["production", "rehearsal"]);
export type ReleaseDestination = z.infer<typeof releaseDestination>;
export function destinationForProject(project: unknown): ReleaseDestination {
  return z.enum([cloudDestination.project, rehearsalProject]).parse(project) === rehearsalProject ? "rehearsal" : "production";
}
export const registryAddressPrefix = (destination: { region: string; project: string }) => `${destination.region}-docker.pkg.dev/${destination.project}`;
export const registryPrefix = registryAddressPrefix(cloudDestination);
const registryForProject = (project: string) => {
  const prefix = `${registryAddressPrefix({ ...cloudDestination, project })}/`;
  return z.string().refine(value => value.startsWith(prefix) && /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/.test(value.slice(prefix.length)));
};
export const registry = registryForProject(cloudDestination.project);
const evidence = z.object({ directory: z.enum(["first", "second"]), manifestDigest: digest,
  contextSha256: hash }).strict();
const loaderUser = `${runtimeIdentities.loader}:${runtimeIdentities.loader}` as const;
export const legacyRuntimePolicy = z.object({
  readOnly: z.literal(true), tmpfs: z.literal("/tmp"), user: z.literal(loaderUser),
}).strict();
export const runtimePolicy = legacyRuntimePolicy.extend({
  cgroupNamespace: z.literal(true).optional(),
  bootstrap: z.object({ kind: z.literal("sealed-root-v1"), user: z.literal("0:0"),
    addedCapabilities: z.tuple([z.literal("CAP_SYS_ADMIN")]) }).strict(),
});
export const sealedRootRuntimePolicy = Object.freeze(runtimePolicy.parse({ readOnly: true, tmpfs: "/tmp", user: loaderUser,
  bootstrap: { kind: "sealed-root-v1", user: "0:0", addedCapabilities: ["CAP_SYS_ADMIN"] } }));
export const confinedEngineRuntimePolicy = Object.freeze(runtimePolicy.parse({ ...sealedRootRuntimePolicy, cgroupNamespace: true }));
export type RuntimePolicy = z.infer<typeof legacyRuntimePolicy> | z.infer<typeof runtimePolicy>;
const keyVersionPath = /^keyRings\/[a-z][a-z0-9-]*\/cryptoKeys\/[a-z][a-z0-9-]*\/cryptoKeyVersions\/[1-9][0-9]*$/;
const imageSignatureForProject = (project: string) => {
  const prefix = `projects/${project}/locations/${cloudDestination.region}/`;
  return z.object({ imageDigest: digest, repository: registryForProject(project),
    keyVersion: z.string().refine(value => value.startsWith(prefix) && keyVersionPath.test(value.slice(prefix.length))),
    publicKeySha256: hash, algorithm: z.literal("RSASSA_PSS_SHA256"),
    tool: z.literal("cosign"), toolVersion: z.literal("v2.4.1"), signatureDigest: digest,
  }).strict();
};

export const imageSignature = imageSignatureForProject(cloudDestination.project);

// Public release facts are shared with offline tooling, never learned from a relay.
const buildFacts = z.object({
  schemaVersion: z.literal(1), releaseId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  sourceCommit: z.string().regex(/^[0-9a-f]{40}$/), sourceEpoch: z.number().int().positive(),
  configSha256: hash, lockSha256: hash, recipeSha256: hash, ignoreSha256: hash, toolchainSha256: hash,
  bundleSha256: hash, bundleVersion: z.string().min(1), relayVersion: z.string().min(1), signingKeySha256: hash,
  workloadPolicySha256: hash, trustValuesSha256: hash,
  imageDigest: digest, artifactSha256: hash, builds: z.tuple([evidence, evidence]),
  runtimePolicy: legacyRuntimePolicy,
  recordedAtPacific: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/),
}).strict();
const independentBuilds = (record: Pick<z.infer<typeof buildFacts>, "builds" | "imageDigest">) => record.builds[0].directory === "first" && record.builds[1].directory === "second" &&
  record.builds.every(item => item.manifestDigest === record.imageDigest) &&
  record.builds[0].contextSha256 === record.builds[1].contextSha256;

// Historical receipts remain parseable for investigation, never for a new release.
export const legacyBuildRecord = buildFacts.refine(independentBuilds, "Independent builds must agree");
export const startupDelivery = z.object({
  startupRecordSha256: hash, startupSourceSha256: hash, engine: enginePin.optional(),
  modelCredentialSha256: hash, modelKeyVersion: z.string().refine(value => {
    try { kmsKeyVersionName(value); return true; } catch { return false; }
  }),
  credentialConfigSha256: hash,
  modelCredentialSource: z.object({ kind: z.literal(productionStartupConfig.modelCredentialSource.kind),
    path: z.literal(productionStartupConfig.modelCredentialSource.path) }).strict(),
}).strict();
const payloadSchema = (paths: Readonly<Record<string, string>>) => z.object(
  Object.fromEntries(Object.values(paths).map(path => [path, hash])),
).strict();
export const version2ImagePayload = payloadSchema(version2ImagePayloadPaths);
export const imagePayload = payloadSchema(productionImagePayloadPaths).extend({
  [engineImagePayloadPaths["engine-sealed.json"]]: hash.optional(),
  ...Object.fromEntries(Object.values(nativeAssetInventory).map(file => [file.path.slice(1), hash.optional()])),
});
export const version2BuildRecord = buildFacts.extend({ schemaVersion: z.literal(2), ...startupDelivery.omit({ engine: true }).shape,
  payloadSha256: version2ImagePayload }).refine(independentBuilds, "Independent builds must agree");
export const buildRecord = buildFacts.extend({ schemaVersion: z.literal(3), ...startupDelivery.shape,
  imageComposition: captureImageComposition.optional(),
  maxTrackedPerClient: clientTrackedQuota.optional(),
  maxConcurrency: relayConcurrency.optional(),
  disabledProbeBridge: z.literal(true).optional(),
  runtimePolicy, payloadSha256: imagePayload, engineMountOnly: z.boolean().optional() }).refine(independentBuilds, "Independent builds must agree")
  .refine(record => !record.disabledProbeBridge || record.imageComposition === "per-call-capture", "Disabled probe bridge requires the capture composition")
  .refine(record => !!record.engine === Object.hasOwn(record.payloadSha256, engineImagePayloadPaths["engine-sealed.json"]), "Engine payload and evidence must agree")
  .refine(record => !!record.engine === (record.runtimePolicy.cgroupNamespace === true), "Engine runtime requires namespaced cgroups")
  .refine(record => Object.values(nativeAssetInventory).every(file => !!record.engine === Object.hasOwn(record.payloadSha256, file.path.slice(1))),
    "Native assets and engine evidence must agree")
  .refine(record => {
    if (!record.engine) return true;
    try { matchEngineKeyPolicy(record.engine.keyPolicy, record); return true; }
    catch { return false; }
  }, "Engine workload policy differs");
export type BuildRecord = z.infer<typeof buildRecord>;
const rehearsalBuildRecord = buildRecord.safeExtend({ testReleaseEnabled: z.literal(true), testEndpointEnabled: z.literal(true).optional() });
export const buildRecordFor = (destination: ReleaseDestination = "production") =>
  releaseDestination.parse(destination) === "rehearsal" ? rehearsalBuildRecord : buildRecord;
export const releaseMode = (destination: ReleaseDestination = "production") =>
  releaseDestination.parse(destination) === "rehearsal" ?
    { name: "TEST", receiptFields: { testReleaseEnabled: true as const } } : { name: "production", receiptFields: {} };
export type AuthenticatedBuildRecord = BuildRecord | z.infer<typeof version2BuildRecord>;

const publicationFacts = z.object({
  schemaVersion: z.literal(1), build: legacyBuildRecord, buildSha256: hash,
  registry,
  remoteDigest: digest, publishedAtPacific: buildRecord.shape.recordedAtPacific,
  workloadTrust: reviewedReference, trustValues: reviewedReference, imageSignature,
}).strict();
type PublicationMatch = Pick<z.infer<typeof publicationFacts>, "remoteDigest" | "registry" | "imageSignature" | "workloadTrust" | "trustValues"> & {
  build: Pick<z.infer<typeof buildFacts>, "imageDigest" | "workloadPolicySha256" | "trustValuesSha256">;
};
const matchingPublication = (record: PublicationMatch) => record.remoteDigest === record.build.imageDigest &&
  record.imageSignature.imageDigest === record.remoteDigest && record.imageSignature.repository === record.registry &&
  record.workloadTrust.sha256 === record.build.workloadPolicySha256 && record.trustValues.sha256 === record.build.trustValuesSha256;
export const legacyPublishedRecord = publicationFacts.refine(matchingPublication, "Published image, signature and policy must match the build");
export const version2PublishedRecord = publicationFacts.extend({ schemaVersion: z.literal(2), build: version2BuildRecord })
  .refine(matchingPublication, "Published image, signature and policy must match the build");
export const publishedRecord = publicationFacts.extend({ schemaVersion: z.literal(3), build: buildRecordFor() })
  .refine(matchingPublication, "Published image, signature and policy must match the build");
// Callers still authenticate exact reviewed receipt bytes and policy before using historical records.
export const authenticatedPublishedRecord = z.union([publishedRecord, version2PublishedRecord]);

// Rehearsal parsers are explicit; production signing and trust readers keep their original restrictions.
const rehearsalPublicationFacts = publicationFacts.extend({ registry: registryForProject(rehearsalProject),
  imageSignature: imageSignatureForProject(rehearsalProject) });
const rehearsalPublishedRecord = rehearsalPublicationFacts.extend({ schemaVersion: z.literal(3), build: buildRecordFor("rehearsal") })
  .refine(matchingPublication, "Published image, signature and policy must match the build");
const rehearsalVersion2PublishedRecord = rehearsalPublicationFacts.extend({ schemaVersion: z.literal(2), build: version2BuildRecord })
  .refine(matchingPublication, "Published image, signature and policy must match the build");
const destinationSchemas = {
  production: { project: cloudDestination.project, registry, imageSignature, publishedRecord,
    authenticatedPublishedRecord },
  rehearsal: { project: rehearsalProject, registry: registryForProject(rehearsalProject),
    imageSignature: imageSignatureForProject(rehearsalProject), publishedRecord: rehearsalPublishedRecord,
    authenticatedPublishedRecord: z.union([rehearsalPublishedRecord, rehearsalVersion2PublishedRecord]) },
};
export const releaseSchemas = (destination: ReleaseDestination = "production") => destinationSchemas[releaseDestination.parse(destination)];

export type ReviewedPolicy = { workloadPolicy: WorkloadPolicy; workloadPolicySha256: string; trustValuesSha256: string };

export function reviewedSigner(record: z.infer<typeof authenticatedPublishedRecord>, policy: WorkloadPolicy): boolean {
  return policy.imageSigningKeyIds.includes(record.imageSignature.publicKeySha256);
}

export function compileTrust(records: readonly { bytes: Uint8Array; reviewedSha256: string; reviewedPolicy?: ReviewedPolicy }[], reviewed: ReviewedPolicy): string {
  const policy = reviewed.workloadPolicy;
  const digests = new Set<string>();
  const engineReleases: { imageDigest: string; engine: EnginePin }[] = [];
  for (const { bytes, reviewedSha256, reviewedPolicy = reviewed } of records) {
    if (!hash.safeParse(reviewedSha256).success || createHash("sha256").update(bytes).digest("hex") !== reviewedSha256) {
      throw new Error("Release record was not reviewed");
    }
    const parsed = authenticatedPublishedRecord.parse(JSON.parse(Buffer.from(bytes).toString("utf8")));
    // Published images retain their original policy/page hashes; overlap is reviewed in the selected policy.
    if (parsed.workloadTrust.sha256 !== reviewedPolicy.workloadPolicySha256 ||
      parsed.trustValues.sha256 !== reviewedPolicy.trustValuesSha256 ||
      !reviewedSigner(parsed, reviewedPolicy.workloadPolicy) ||
      !Object.entries(reviewedPolicy.workloadPolicy).every(([field, values]) => field === "version" ||
        (values as readonly string[]).every(value => policy[field as Exclude<keyof WorkloadPolicy, "version">].includes(value)))) {
      throw new Error("Published policy or signer differs");
    }
    const engine = "engine" in parsed.build ? parsed.build.engine : undefined;
    if (digests.has(parsed.remoteDigest) && (engine || engineReleases.some(release => release.imageDigest === parsed.remoteDigest)))
      throw new Error("Duplicate release image");
    if (engine) {
      matchEngineKeyPolicy(engine.keyPolicy, reviewedPolicy);
      engineReleases.push({ imageDigest: parsed.remoteDigest, engine });
    }
    digests.add(parsed.remoteDigest);
  }
  return `${JSON.stringify({ ...policy, imageDigests: [...digests].sort(),
    ...(engineReleases.length ? { engineReleases: engineReleases.sort((a, b) => a.imageDigest.localeCompare(b.imageDigest)) } : {}) }, null, 2)}\n`;
}
