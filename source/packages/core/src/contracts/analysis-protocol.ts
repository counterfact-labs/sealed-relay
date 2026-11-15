import { z } from "zod";

export const ANALYSIS_PROTOCOL = 2;
const version = z.string().min(1).max(128);
const capabilities = ["file_reads", "repository_listing", "sealed_delivery"] as const;
export const analysisCapabilities = z.strictObject({ protocol: z.literal(ANALYSIS_PROTOCOL), bundleVersion: version, engineVersion: version,
  capabilities: z.array(z.enum(capabilities)).refine(values => values.length === capabilities.length && new Set(values).size === capabilities.length) });

// The frozen declaration and active network revision share one protocol owner.
export const DECLARED_ANALYSIS_PROTOCOL = ANALYSIS_PROTOCOL;
export function analysisCapabilitiesV2() {
  return z.strictObject({ ...analysisCapabilities.shape, protocol: z.literal(DECLARED_ANALYSIS_PROTOCOL) })
    .refine(value => analysisCapabilities.safeParse({ ...value, protocol: ANALYSIS_PROTOCOL }).success);
}
