import { engineResourcePolicySchema } from "../../relay/engine-resources";
import { relayConcurrency } from "../../contract/relay-concurrency";
import { enginePin } from "../../contract/engine";
import { z } from "zod";
import { captureImageComposition, digest, hash as sha256, imageSignature, registry, releaseSchemas, type ReleaseDestination } from "../../gatekeeper/trust/release";
import { releaseExecutionProfile } from "@counterfact-labs/analysis-core/contracts/release-profile";
import { command } from "./command";
import { reference } from "./reviewed-file";
import { releaseDestination } from "./release-settings";
import { clientTrackedQuota } from "../../contract/relay-tracked-quota";
import { billingEndpointFor, billingProfile } from "../../relay/production-config";

export const nativeCompiler = z.object({
  kind: z.literal("gcc-static-amd64-v1"),
  root: z.string().regex(/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/),
  version: z.string().regex(/^gcc .{1,200}$/),
  compilerSha256: sha256,
  // This covers the complete directory, including gcc, cc1, assembler, linker and target sysroot.
  sysrootSha256: sha256,
}).strict();
export type NativeCompiler = z.infer<typeof nativeCompiler>;

// A reviewed file pins inputs; operators never choose new trust through shell overrides.
export const releaseConfigFields = z.object({
  schemaVersion: z.literal(1),
  releaseId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  sourceCommit: z.string().regex(/^[0-9a-f]{40}$/),
  sourceEpoch: z.number().int().min(1).max(4102444800),
  relayVersion: z.string().regex(/^[a-zA-Z0-9._-]+$/),
  bundleVersion: z.string().regex(/^[a-zA-Z0-9._-]+$/),
  bundleSha256: sha256, engine: enginePin.optional(),
  signingKeySha256: sha256,
  workloadTrust: reference, trustValues: reference, cloudConfig: reference,
  startup: reference, credential: reference,
  // Final consumers follow the original collector request rather than choosing a new preliminary file.
  postTBillingRequest: reference.optional(),
  imageSigning: z.object({ publicKey: reference, publicKeySha256: sha256, toolVersion: imageSignature.shape.toolVersion }).strict(),
  lockSha256: sha256,
  recipeSha256: sha256,
  ignoreSha256: sha256,
  baseImage: z.string().regex(/^gcr\.io\/distroless\/nodejs24-debian13@sha256:[0-9a-f]{64}$/),
  frontend: z.string().regex(/^docker\/dockerfile@sha256:[0-9a-f]{64}$/),
  nodeVersion: z.string().regex(/^24\.\d+\.\d+$/),
  npmVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  esbuildVersion: z.literal("0.28.2"),
  buildxVersion: z.string().regex(/^v\d+\.\d+\.\d+$/),
  dockerVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  dockerGitCommit: z.string().regex(/^[0-9a-f]{7,40}$/),
  buildkitVersion: z.string().regex(/^v\d+\.\d+\.\d+$/),
  builder: z.literal("default"),
  platform: z.literal("linux/amd64"),
  nativeCompiler: nativeCompiler.optional(),
  engineMountOnly: z.boolean().optional(),
  engineResources: engineResourcePolicySchema.optional(),
  imageComposition: captureImageComposition.optional(),
  maxTrackedPerClient: clientTrackedQuota.optional(),
  maxConcurrency: relayConcurrency.optional(),
  disabledProbeBridge: z.literal(true).optional(),
  billingProfile: billingProfile.optional(),
  stagingBillingEndpoint: z.string().refine(value => {
    try { billingEndpointFor("staging", value); return true; } catch { return false; }
  }, "Invalid release billing destination").optional(),
  registry,
}).strict();
export const validBillingDestination = (config: { billingProfile?: unknown; stagingBillingEndpoint?: unknown }) => {
  try { billingEndpointFor(config.billingProfile, config.stagingBillingEndpoint); return true; } catch { return false; }
};
export const releaseConfig = releaseConfigFields.refine(validBillingDestination, "Invalid release billing destination");
export const releaseConfigFor = (destination: ReleaseDestination = "production") =>
  releaseConfigFields.extend({ registry: releaseSchemas(destination).registry }).refine(validBillingDestination, "Invalid release billing destination");
export type ReleaseConfig = z.infer<typeof releaseConfig>;

export type ImageReleaseInputs = Pick<ReleaseConfig, "relayVersion" | "imageComposition" | "engineMountOnly" | "maxTrackedPerClient" | "maxConcurrency" | "disabledProbeBridge" | "billingProfile" | "stagingBillingEndpoint"> & { engine?: unknown };

export const buildTakesEngine = (config: Pick<ImageReleaseInputs, "engine">): boolean => config.engine !== undefined;

/** Only reviewed inputs select capture; an absent engine never changes the default composition. */
export function reviewedRuntimeEntry(config?: ImageReleaseInputs): "relay/production-server.ts" | "relay/capture-server.ts" {
  if (config?.imageComposition === undefined) return "relay/production-server.ts";
  captureImageComposition.parse(config.imageComposition);
  if (releaseExecutionProfile(config.relayVersion).engineRequired || buildTakesEngine(config) || nativeEngineMountOnly(config))
    throw new Error("Production release differs from build inputs");
  return "relay/capture-server.ts";
}

export function readDisabledProbeBridgeSettings(env: NodeJS.ProcessEnv): { disabledProbeBridgeEnabled?: true } {
  return env.CF_RELAY_DISABLED_PROBE_BRIDGE === "1" ? { disabledProbeBridgeEnabled: true } : {};
}

export function readTestBuildCompositionSettings(env: NodeJS.ProcessEnv) {
  return { narrowTestCompositionEnabled: env.CF_RELAY_NARROW_TEST_COMPOSITION === "1",
    captureDispatchEnabled: env.CF_RELAY_CAPTURE_DISPATCH !== "0",
    ...readDisabledProbeBridgeSettings(env),
    ...(["0", "1"].includes(env.CF_RELAY_REVIEWED_CLIENT_QUOTA ?? "") ?
      { reviewedClientQuotaEnabled: env.CF_RELAY_REVIEWED_CLIENT_QUOTA === "1" } : {}),
    ...(env.CF_RELAY_REVIEWED_CONCURRENCY === "1" ? { reviewedConcurrencyEnabled: true as const } : {}),
    destination: releaseDestination(env) };
}

export type BuildCompositionSettings = Pick<ReturnType<typeof readTestBuildCompositionSettings>, "captureDispatchEnabled" | "reviewedClientQuotaEnabled" | "reviewedConcurrencyEnabled" | "disabledProbeBridgeEnabled">;

export function reviewedMaxTrackedPerClient(config?: ImageReleaseInputs,
  settings: BuildCompositionSettings = readTestBuildCompositionSettings({})): number | undefined {
  if (config?.maxTrackedPerClient !== undefined && settings.reviewedClientQuotaEnabled === undefined)
    throw new Error("Production release differs from build inputs");
  return settings.reviewedClientQuotaEnabled ? clientTrackedQuota.parse(config?.maxTrackedPerClient) : undefined;
}

export function reviewedMaxConcurrency(config?: ImageReleaseInputs,
  settings: BuildCompositionSettings = readTestBuildCompositionSettings({})): number | undefined {
  return settings.reviewedConcurrencyEnabled
    ? releaseConfigFields.shape.maxConcurrency.unwrap().parse(config?.maxConcurrency) : undefined;
}

export function reviewedRuntimeDefines(config?: ImageReleaseInputs,
  settings: BuildCompositionSettings = readTestBuildCompositionSettings({})): Record<string, string> {
  const profile = billingProfile.parse(config?.billingProfile ?? "production");
  const endpoint = billingEndpointFor(profile, config?.stagingBillingEndpoint);
  const maxTrackedPerClient = reviewedMaxTrackedPerClient(config, settings);
  const maxConcurrency = reviewedMaxConcurrency(config, settings);
  if ((config?.disabledProbeBridge === true) !== (settings.disabledProbeBridgeEnabled === true) ||
    settings.disabledProbeBridgeEnabled && reviewedRuntimeEntry(config) !== "relay/capture-server.ts")
    throw new Error("Production release differs from build inputs");
  // Only the reviewed capture composition can carry this capability; launch settings cannot add it.
  return { __RELAY_CAPTURE_DISPATCH_ENABLED__: String(reviewedRuntimeEntry(config) === "relay/capture-server.ts" && settings.captureDispatchEnabled),
    ...(profile === "staging" ? { __RELAY_BILLING_PROFILE__: JSON.stringify(profile),
      __RELAY_STAGING_BILLING_ENDPOINT__: JSON.stringify(endpoint) } : {}),
    ...(settings.disabledProbeBridgeEnabled ? { __RELAY_DISABLED_PROBE_BRIDGE_ENABLED__: "true" } : {}),
    ...(maxTrackedPerClient === undefined ? {} : { __RELAY_MAX_TRACKED_PER_CLIENT__: String(maxTrackedPerClient) }),
    ...(maxConcurrency === undefined ? {} : { __RELAY_GLOBAL_MAX_CONCURRENCY__: String(maxConcurrency) }) };
}

/** The cloud-only rehearsal seals an engine separately; its capture image cannot load one. */
export function reviewedTestBuildPlan(config: ImageReleaseInputs & Pick<ReleaseConfig, "registry">,
  engine: string | undefined, settings: ReturnType<typeof readTestBuildCompositionSettings>) {
  releaseSchemas(settings.destination).registry.parse(config.registry);
  const runtimeEntry = reviewedRuntimeEntry(config);
  if (settings.narrowTestCompositionEnabled) {
    if (settings.destination !== "rehearsal" || runtimeEntry !== "relay/capture-server.ts")
      throw new Error("Production release differs from build inputs");
  }
  const takesEngine = settings.narrowTestCompositionEnabled ? buildTakesEngine(config) : true;
  if (takesEngine && !engine) throw new Error("Build engine evidence missing");
  return { settings: { ...settings }, runtimeEntry, engineArguments: takesEngine ? ["--engine", engine!] : [],
    engineUse: takesEngine ? "image" as const : "separate-sealing-proof" as const,
    ...(!takesEngine && engine !== undefined ? { engineArgumentIgnored: true as const } : {}) };
}

export const nativeEngineMountOnly = (config: Pick<ReleaseConfig, "engineMountOnly">): boolean => config.engineMountOnly ?? false;

export function reviewedBaseDiffIds(config: Pick<ReleaseConfig, "baseImage">, run = command): string[] {
  // Inspect the reviewed digest locally so an absent base cannot trigger a network fetch.
  const bytes = run("docker", ["image", "inspect", "--format", "{{json .RootFS.Layers}}", config.baseImage]);
  return z.array(digest).min(1).parse(JSON.parse(bytes.toString("utf8")));
}
