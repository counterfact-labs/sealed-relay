import { createHash } from "node:crypto";
import { z } from "zod";
import { analysisSourcePath as path, analysisSourceHash as hash, analysisSourceCommit } from "./analysis-source";
import { parseAnalysisSize, type AnalysisSize } from "./analysis-size";
import { READ_LIMITS } from "../conventions/read-limits";

const count = z.number().int().nonnegative().safe();
const positive = count.positive();
const text = z.string().min(1);
const id = z.uuid();
const finite = z.number().finite();
const maxReportRows = 10000;
const unique = <T>(values: readonly T[]) => new Set(values).size === values.length;
const paths = z.array(path).refine(unique);
const ids = z.array(id).refine(unique);
const stepIndexes = z.array(count).refine(unique);
const modelChoices = z.array(text).refine(unique);

export const fileEditSchema = z.strictObject({ path, beforeHash: hash.nullable(), after: z.string().nullable() });
export type FileEdit = z.infer<typeof fileEditSchema>;

/** Ignore case on every host so a variant cannot bypass protection on a case-insensitive disk. */
export function costCurvePathAllowed(value: string, blockedPaths: readonly string[] = []): boolean {
  if (!path.safeParse(value).success || value.split("/").some(part => part.toLowerCase() === ".git")) return false;
  const folded = value.toLowerCase();
  return !blockedPaths.some(blocked => {
    const other = blocked.toLowerCase();
    return folded === other || folded.startsWith(`${other}/`) || other.startsWith(`${folded}/`);
  });
}

/** Source and generated edits use the same portable paths and lossless text bytes. */
export function costCurveFileAllowed(path: string, text: string): boolean {
  return costCurvePathAllowed(path) && !text.includes("\0") && Buffer.from(text, "utf8").toString("utf8") === text;
}

export function costCurveHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

// New + re-sent = context. Cacheable overlaps either and never adds to context; null means unavailable.
export const tokenReportSchema = z.strictObject({ context: count, new: count.nullable(), cacheable: count.nullable(),
  resent: count.nullable(), output: count }).refine(value =>
  (value.new === null || value.new <= value.context) && (value.resent === null || value.resent <= value.context)
  && (value.cacheable === null || value.cacheable <= value.context)
  && (value.new === null || value.resent === null || value.new + value.resent === value.context));
export type TokenReport = z.infer<typeof tokenReportSchema>;

export const evalRowSchema = z.strictObject({ caseIndex: count, repetition: count, score: finite,
  steps: z.array(z.strictObject({ stepIndex: count, score: finite })).max(10000).refine(values => unique(values.map(value => value.stepIndex))),
  tokens: tokenReportSchema, prefillMs: finite.nonnegative().nullable() });
export type EvalRow = z.infer<typeof evalRowSchema>;
const rows = z.array(evalRowSchema).max(maxReportRows)
  .refine(values => unique(values.map(value => `${value.caseIndex}:${value.repetition}`)));
const trace = z.array(tokenReportSchema).max(10000).nullable();
export const evalReportSchema = z.strictObject({ row: evalRowSchema, turns: trace }).refine(({ row, turns }) => {
  if (turns === null) return true;
  return (["context", "new", "cacheable", "resent", "output"] as const).every(key => {
    const total = row.tokens[key];
    if (total === null) return true;
    let minimum = 0, maximum = 0;
    for (const turn of turns) {
      const value = turn[key];
      const opposite = key === "new" ? turn.resent : key === "resent" ? turn.new : null;
      // A reported complementary component constrains the missing value without inventing a measurement.
      const implied = value ?? (opposite === null ? null : turn.context - opposite);
      minimum += implied ?? 0;
      maximum += implied ?? turn.context;
    }
    return minimum <= total && total <= maximum;
  });
});
export type EvalReport = z.infer<typeof evalReportSchema>;
export const evalRequestSchema = z.strictObject({ root: text, caseId: text, caseIndex: count, repetition: count, seed: count, variantId: text });
export type EvalRequest = z.infer<typeof evalRequestSchema>;
export const evalTransportSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("command"), argv: z.array(z.string()).min(1).refine(argv => argv[0].length > 0) }),
  z.strictObject({ kind: z.literal("endpoint"), url: z.url({ protocol: /^https?$/ }) }),
]);
export type EvalTransport = z.infer<typeof evalTransportSchema>;
export type EvalInvoker = (request: EvalRequest, signal: AbortSignal) => Promise<EvalReport>;
export const evalFailureCodeSchema = z.enum(["eval_failed", "eval_timeout", "eval_cancelled", "invalid_report"]);
export type EvalFailureCode = z.infer<typeof evalFailureCodeSchema>;

const callSite = z.strictObject({ path, line: positive, start: count.nullable() });
const stepMap = z.array(z.strictObject({ stepIndex: count, ...callSite.shape }))
  .max(10000).refine(values => unique(values.map(value => value.stepIndex)));
const options = z.strictObject({ modelChoices, stepMap });
export const experimentConfigSchema = z.strictObject({ version: z.literal(1), projectId: id,
  caseIds: z.array(text).min(1).max(maxReportRows).refine(unique), repetitions: positive.default(3), maxVariants: positive.max(100),
  maxCaseRuns: positive, timeoutMs: positive, metricDirection: z.enum(["maximize", "minimize"]),
  costAxis: z.enum(["tokens", "prefillMs"]), transport: evalTransportSchema, protectedPaths: paths,
  selectedCandidateIds: ids, ...options.shape });
export type ExperimentConfig = z.infer<typeof experimentConfigSchema>;

export const tokenSavingEstimateSchema = z.strictObject({ label: z.literal("estimate"),
  context: z.strictObject({ new: count.nullable(), cacheable: count.nullable(), resent: count.nullable() }),
  output: count.nullable(), basis: z.enum(["static", "trace"]), assumptions: z.array(text) });
export type TokenSavingEstimate = z.infer<typeof tokenSavingEstimateSchema>;
export const costCandidateSchema = z.strictObject({ id, agentId: id, title: text,
  kind: z.enum(["mechanical", "model_swap", "architecture"]),
  operation: z.enum(["trim_context", "cache", "model_swap", "split", "move_to_code", "route"]),
  callSite: callSite.nullable(), modelChoice: text.nullable(), targets: paths, stepIndexes,
  risk: text, estimate: tokenSavingEstimateSchema });
export type CostCandidate = z.infer<typeof costCandidateSchema>;

export const costProposalSchema = z.strictObject({ agentId: id, commit: analysisSourceCommit,
  sourceHashes: z.array(z.strictObject({ path, hash })).max(READ_LIMITS.archive.files)
    .refine(values => unique(values.map(value => value.path))),
  candidates: z.array(costCandidateSchema).refine(values => unique(values.map(value => value.id))),
}).refine(value => {
  const admitted = new Set(value.sourceHashes.map(source => source.path));
  return value.candidates.every(candidate => candidate.agentId === value.agentId
    && candidate.targets.every(target => admitted.has(target)) && (candidate.callSite === null || admitted.has(candidate.callSite.path)));
});
export type CostProposal = z.infer<typeof costProposalSchema>;

export const costObservationsSchema = z.strictObject({ scores: rows, trace });
export type CostObservations = z.infer<typeof costObservationsSchema>;
const context = { agentId: id, options, observations: costObservationsSchema };
export const costCurveContextSchema = z.strictObject(context);
export type CostCurveContext = z.infer<typeof costCurveContextSchema>;
export const costCurveCommandSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...context, kind: z.literal("propose") }),
  z.strictObject({ ...context, kind: z.literal("materialize"), proposal: costProposalSchema,
    selectedCandidateIds: ids, protectedPaths: paths }).refine(value => value.agentId === value.proposal.agentId
      && value.selectedCandidateIds.every(selected => value.proposal.candidates.some(candidate => candidate.id === selected))),
]);
export type CostCurveCommand = z.infer<typeof costCurveCommandSchema>;
export const costCurveAnswerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("propose"), proposal: costProposalSchema }),
  z.strictObject({ kind: z.literal("materialize"),
    variants: z.array(z.strictObject({ candidateId: id, edits: z.array(fileEditSchema).refine(values => unique(values.map(value => value.path))) })),
    failures: z.array(z.strictObject({ candidateId: id, code: z.enum(["generation_failed", "generation_timeout"]) })),
  }).refine(value => unique([...value.variants, ...value.failures].map(item => item.candidateId))),
]);
export type CostCurveAnswer = z.infer<typeof costCurveAnswerSchema>;

// Console uploads have only opaque identities and measurements; source and traces stay local or in the authenticated engine session.
export const costMetricsSchema = z.strictObject({ version: z.literal(1), experimentId: id, agentId: id, jobId: id,
  projectId: id, trialIndex: count, baseline: rows, variant: rows });
export type CostMetrics = z.infer<typeof costMetricsSchema>;
const analysisSize = z.custom<AnalysisSize>(value => {
  try { parseAnalysisSize(value); return true; } catch { return false; }
});
export const costStartRequestSchema = z.strictObject({ experimentId: id, agentId: id, projectId: id, size: analysisSize });
export type CostStartRequest = z.infer<typeof costStartRequestSchema>;
export const costCurveApiInputSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("start"), start: costStartRequestSchema }),
  z.strictObject({ action: z.literal("metrics"), metrics: costMetricsSchema }),
]);
export type CostCurveApiInput = z.infer<typeof costCurveApiInputSchema>;
