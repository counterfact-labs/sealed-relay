import { z } from "zod";
import type { JobSettings } from "../settings";
import type { FileAdmissionContext, ResolvedFileAdmissionContext } from "../contracts/files";

/** File and stage allowances stay separate where the reading routes differ. */
export const READ_LIMITS = {
  archive: {
    bytes: 60_000_000, // Bound retained, uncompressed repository text.
    files: 20_000, // Larger repositories keep the files that fit and report the rest.
  },
  conventionImport: {
    fileBytes: 50_000, // One file cannot consume the whole GitHub convention import.
    totalBytes: 120_000, // Prompt and tool definitions share the core import budget.
    skillBytes: 600_000, // Skills cannot displace the core definitions.
    skillFiles: 60, // Bound the number of skill blobs fetched.
    extractionFiles: 25, // Bound fallback sources sent for model extraction.
  },
  sourceFetch: {
    instructionBytes: 600_000, // Code cannot crowd out instructions and references.
    codeBytes: 300_000, // Bound fetched code stored in the analysis job.
    htmlReferenceBytes: 30_000, // Reference pages can carry much irrelevant markup.
    codeFileBytes: 60_000, // One scored file cannot consume either fetch budget.
    codeFiles: 60, // Bound scored code reads without counting instructions.
  },
  codeScan: {
    files: 400, // Bound repository reads during agent discovery.
    bytes: 3_000_000, // Bound the total text scanned for agents.
    fileBytes: 200_000, // Oversized files are skipped rather than consuming the scan.
  },
  candidateFetch: {
    check: 120_000, // Bound files read for possible agents' model checks.
    pointers: 120_000, // Bound files explicitly named by counterfact.json.
  },
  codeAgent: {
    extraBytes: 40_000, // Each agent gets its own allowance for supporting files.
    importBytes: 2_000_000, // Already-read text and new files share one import ceiling.
    toolCodeFiles: 5, // Bound implementation files attached to each agent.
  },
  survey: {
    fileBytes: 5_000_000, // Larger files are reported instead of outlined.
    files: 60, // Bound the files outlined for the model reader.
  },
  localCheck: {
    uploadBytes: 1_800_000, // Leave room for JSON escaping and metadata in the upload.
  },
  verification: {
    sourceBytes: 120_000, // Bound tested instructions independently of import budgets.
  },
} as const;

for (const group of Object.values(READ_LIMITS)) Object.freeze(group);
Object.freeze(READ_LIMITS);

export type ReadLimits = {
  readonly [Group in keyof typeof READ_LIMITS]: {
    readonly [Limit in keyof typeof READ_LIMITS[Group]]: number;
  };
};

/** Keep read-limit policy independent of the saved-setting/session schema graph. */
export function raisedReadLimitsEnabled(settings: JobSettings): boolean {
  return settings.CF_RAISED_READ_LIMITS === "1";
}

// Captured tables use exactly the same groups and keys as the allowance owner.
const capturedLimitGroups = Object.fromEntries(Object.entries(READ_LIMITS).map(([group, values]) => [group,
  z.strictObject(Object.fromEntries(Object.keys(values).map(key => [key, z.number().int().positive().safe()])))
])) as unknown as { [Group in keyof ReadLimits]: z.ZodType<ReadLimits[Group]> };
export const capturedReadLimitsSchema: z.ZodType<ReadLimits> = z.strictObject(capturedLimitGroups);

/** Both profiles retain the baseline until measured quality and cost permit raised values. */
export function readLimits(settings: JobSettings): ReadLimits {
  void settings;
  return READ_LIMITS;
}

/** Product boundaries translate the code; the error retains diagnostics for internal reports. */
export class CapturedReadLimitsError extends Error {
  readonly code = "missing_captured_read_limits";
  constructor(purpose: string) {
    super(`Captured read limits are required for ${purpose}.`);
  }
}

/** Migrated readers must use their captured table; legacy calls may still omit it. */
export function requireCapturedReadLimits(settings: JobSettings, limits: ReadLimits | undefined, purpose: string): ReadLimits | undefined {
  if (raisedReadLimitsEnabled(settings) && !limits) throw new CapturedReadLimitsError(purpose);
  return limits;
}

/** Outer starts choose the table here; inner readers require the captured admission. */
export function resolveFileAdmission(settings: JobSettings, admission: FileAdmissionContext = {}): ResolvedFileAdmissionContext {
  return { ...admission, limits: admission.limits ?? readLimits(settings) };
}

/** Legacy hosted imports have two extra pools that shared imports do not consume. */
export function legacyHostedReadLimits(): ReadLimits & {
  candidateFetch: ReadLimits["candidateFetch"] & { strongPrompts: number; strongExtras: number };
} {
  return Object.freeze({ ...READ_LIMITS, candidateFetch: Object.freeze({
    strongPrompts: 300_000, strongExtras: 100_000, ...READ_LIMITS.candidateFetch,
  }) });
}
