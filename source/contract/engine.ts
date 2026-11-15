import { z } from "zod";
import { ANALYSIS_PROTOCOL, analysisCapabilities } from "@counterfact-labs/analysis-core/contracts/relay-analysis";
import { stableStringify } from "@counterfact-labs/analysis-core/llm/stable-json";
import type { WorkloadPolicy } from "../gatekeeper/trust/policy";
import { workloadHardware } from "../gatekeeper/trust/schema";
import { kmsKeyName } from "../transport/kms";

export const ENGINE_ABI = 2;
export const ENGINE_SPAWNER_CONTRACT = 2;
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const version = z.string().min(1).max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
export const engineIdentity = z.strictObject({
  abi: z.literal(ENGINE_ABI), protocol: z.literal(ANALYSIS_PROTOCOL), spawnerContract: z.literal(ENGINE_SPAWNER_CONTRACT),
  engineVersion: version, coreVersion: version, logicCommit: z.string().regex(/^[0-9a-f]{40}$/),
  programSha256: hash, closureSha256: hash,
});
export type EngineIdentity = z.infer<typeof engineIdentity>;
export const engineKeyPolicy = z.strictObject({
  wrappingKey: z.string().refine(value => { try { kmsKeyName(value); return true; } catch { return false; } }),
  workloadPolicySha256: hash, hardware: workloadHardware,
});
export type EngineKeyPolicy = z.infer<typeof engineKeyPolicy>;
export const enginePin = engineIdentity.extend({ artifactSha256: hash, keyPolicy: engineKeyPolicy }).strict();
export type EnginePin = z.infer<typeof enginePin>;
export const analysisRelease = z.strictObject({ engine: enginePin, wire: analysisCapabilities }).refine(value =>
  value.wire.protocol === value.engine.protocol && value.wire.engineVersion === value.engine.engineVersion);
export type AnalysisRelease = z.infer<typeof analysisRelease>;

type KeyPolicyRelease = { bundleKey: string; workloadPolicy: WorkloadPolicy; workloadPolicySha256: string };
// Receipts preserve their historical fields; check every independently supplied fact at that boundary.
type KeyPolicyEvidence = Partial<KeyPolicyRelease> & (Pick<KeyPolicyRelease, "bundleKey"> | Pick<KeyPolicyRelease, "workloadPolicySha256">);
export function matchEngineKeyPolicy(keyPolicy: EngineKeyPolicy, release: KeyPolicyEvidence): void {
  const policy = engineKeyPolicy.parse(keyPolicy);
  if (release.bundleKey !== undefined && policy.wrappingKey !== kmsKeyName(release.bundleKey) ||
    release.workloadPolicySha256 !== undefined && policy.workloadPolicySha256 !== release.workloadPolicySha256 ||
    release.workloadPolicy !== undefined && !release.workloadPolicy.hardwareModels.includes(policy.hardware))
    throw new Error("Invalid engine key policy");
}

export function samePin(left: EnginePin | undefined, right: EnginePin | undefined): boolean {
  if (!left || !right) return left === right;
  return stableStringify(enginePin.parse(left)) === stableStringify(enginePin.parse(right));
}

/** Historical releases carry no engine. New analysis evidence must be complete and agree at every boundary. */
export function matchAnalysisRelease(value: unknown, pin: EnginePin, bundleVersion: string): void {
  const parsed = analysisRelease.parse(value);
  if (!samePin(parsed.engine, pin) || parsed.wire.bundleVersion !== bundleVersion)
    throw new Error("Analysis release differs");
}
