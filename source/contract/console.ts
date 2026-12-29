import { z } from "zod";
import { ANALYSIS_SELECTION_LIMITS } from "@counterfact-labs/analysis-core/contracts/analysis-selection";
import { parseAnalysisSize, type AnalysisSize } from "@counterfact-labs/analysis-core/contracts/analysis-size";
import { canonicalUuidSchema as uuid, matchingFindingNumbers, numberedFindingsSchema } from "./findings";
import { publicReportSchema } from "@counterfact-labs/analysis-core/contracts/relay-analysis";
import { PLANNED_INPUT_BYTES } from "@counterfact-labs/analysis-core/requests/planned-limits";
import { projectArchitectureSchema } from "./project-architecture";
import { intakeFinding as localFindingSchema, nonblankText as text, RESULT_CHECK_LIMITS, validIntakeText } from "@counterfact-labs/analysis-core/contracts/intake-finding";
export { localFindingSchema };
import { selectionStartIdentitySchema, type SelectionStartIdentity } from "./selection-metadata";
import { FAILURE_REASONS } from "./cli-refusals";

export const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/);
const money = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const runBudgetMicroSchema = money.positive();
const count = (max: number) => z.number().int().positive().max(max);

// These data-only boundaries follow the SaaS local start, reservation and findings owners; see docs/provenance.md.
export const LOCAL_START_EXECUTION_HEADER = { name: "x-counterfact-execution", value: "local" } as const;
export const LOCAL_START_BODY_LIMIT = 2 * 1024 * 1024;
export const ANALYSIS_SIZE_HEADER = "x-counterfact-analysis-size";
export const START_ATTEMPT_HEADER = "x-counterfact-start-attempt";
export const SELECTION_IDENTITY_HEADER = "x-counterfact-selection";
export const ANALYSIS_SIZE_HEADER_LIMIT = 256;
export const ADD_TO_ANALYSIS_HEADER = "x-counterfact-add-to-analysis";
export type LocalStartMetadata = Readonly<{ analysisSize: AnalysisSize; startAttempt: string; selection?: SelectionStartIdentity; addToAnalysisId?: string }>;

/** Additive headers let older consoles keep accepting the unchanged, strict start body. */
export function serializeLocalStartMetadata(metadata: LocalStartMetadata): Readonly<Record<string, string>> {
  const size = JSON.stringify(parseAnalysisSize(metadata.analysisSize));
  if (Buffer.byteLength(size, "utf8") > ANALYSIS_SIZE_HEADER_LIMIT) throw new Error("Invalid analysis size header");
  return { [ANALYSIS_SIZE_HEADER]: size, [START_ATTEMPT_HEADER]: uuid.parse(metadata.startAttempt),
    ...(metadata.addToAnalysisId ? { [ADD_TO_ANALYSIS_HEADER]: uuid.parse(metadata.addToAnalysisId) } : {}),
    ...(metadata.selection === undefined ? {} : { [SELECTION_IDENTITY_HEADER]: JSON.stringify(selectionStartIdentitySchema.parse(metadata.selection)) }) };
}

/** Missing measurements preserve old clients; present measurements must be complete. */
export function parseLocalStartMetadata(headers: Pick<Headers, "get">): LocalStartMetadata | undefined {
  const raw = headers.get(ANALYSIS_SIZE_HEADER);
  if (raw === null) return undefined;
  if (Buffer.byteLength(raw, "utf8") > ANALYSIS_SIZE_HEADER_LIMIT) throw new Error("Invalid analysis size header");
  const selection = headers.get(SELECTION_IDENTITY_HEADER);
  return { analysisSize: parseAnalysisSize(JSON.parse(raw)), startAttempt: uuid.parse(headers.get(START_ATTEMPT_HEADER)),
    ...(headers.get(ADD_TO_ANALYSIS_HEADER) === null ? {} : { addToAnalysisId: uuid.parse(headers.get(ADD_TO_ANALYSIS_HEADER)) }),
    ...(selection === null ? {} : { selection: selectionStartIdentitySchema.parse(JSON.parse(z.string().max(256).parse(selection))) }) };
}

const localStartPath = z.string().min(1).max(4096).refine(value => !value.includes("\\") && !value.includes("\0") && !value.startsWith("/")
  && value.split("/").every(part => part !== ".." && part !== "." && part !== ""));
const ciAgentName = z.string().regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u).trim().min(1).max(200);
const ciRef = z.string().min(1).max(255).regex(/^[^\s\p{C}]+$/u);
export const ciStartSchema = z.strictObject({
  agentName: ciAgentName, ref: ciRef, mode: z.enum(["compare", "record"]),
  files: z.array(z.strictObject({ path: localStartPath, hash: z.string().regex(/^[a-f\d]{64}$/i) })).min(1).max(ANALYSIS_SELECTION_LIMITS.files)
    .refine(files => new Set(files.map(file => file.path)).size === files.length).optional(),
}).refine(ci => ci.mode !== "record" || ci.files !== undefined);
export type CiStart = z.infer<typeof ciStartSchema>;
export const ciBaselineRefSchema = z.strictObject({ checkId: uuid, commit: z.string().nullable(), recordedAt: z.iso.datetime() });
export type CiBaselineRef = z.infer<typeof ciBaselineRefSchema>;
export const LOCAL_FINDINGS_BODY_LIMIT = 2 * 1024 * 1024;
export const LOCAL_FINDINGS_QUOTE_LIMIT = RESULT_CHECK_LIMITS.quoteBytes;
export const LOCAL_FINDINGS_TEXT_LIMIT = RESULT_CHECK_LIMITS.textBytes;
export const ciBaselineSchema = ciBaselineRefSchema.extend({ sites: z.array(z.strictObject({
  index: money, findingId: uuid, path: z.string().min(1).max(4096), quote: z.string().max(LOCAL_FINDINGS_QUOTE_LIMIT),
})).max(1000) });
export type CiBaseline = z.infer<typeof ciBaselineSchema>;
export const ciResultSchema = z.strictObject({
  agentName: ciAgentName, mode: z.enum(["compare", "record"]), ref: ciRef,
  comparison: z.enum(["compared", "no_baseline", "recorded", "superseded"]), baseline: ciBaselineRefSchema.nullable(),
  // headline and ifLeft match a current finding's fields, so the PR reply can show "If left" for fixed findings too (CI-41).
  fixedFindings: z.array(z.strictObject({ id: uuid, title: z.string(), file: z.string().nullable(), line: z.number().int().nullable(),
    severity: z.string().nullable(), explanation: z.string(), headline: z.string().optional(), ifLeft: z.string().optional() })).optional(),
});
export type CiResult = z.infer<typeof ciResultSchema>;

const localStartIdentitySchema = z.strictObject({
  execution: z.literal("local"), remoteUrl: z.string().max(4096).nullable(), relPath: z.string().max(4096),
  folderName: z.string().trim().min(1).max(255), branch: z.string().max(4096).nullable().optional(),
  localFolderId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  projectMigration: z.union([z.literal("new"), uuid]).optional(),
}).refine(input => input.projectMigration === undefined || input.localFolderId !== undefined);
export const localStartTargetSchema = localStartIdentitySchema.safeExtend({ dirty: z.boolean().nullable().optional() });
export const localStartRequestSchema = localStartIdentitySchema.safeExtend({
  ci: ciStartSchema.optional(),
  commit: z.string().max(4096).nullable().optional(), dirty: localStartTargetSchema.shape.dirty,
  files: z.array(z.strictObject({ path: localStartPath, size: money })).min(1)
    .refine(files => new Set(files.map(file => file.path)).size === files.length),
});
export type LocalStartInput = z.infer<typeof localStartRequestSchema>;
export const localStartResponseSchema = z.strictObject({ jobId: uuid, projectId: uuid, ciBaseline: ciBaselineSchema.nullable().optional() });
export const localStartResultSchema = z.union([localStartResponseSchema, z.strictObject({ ciUnchanged: ciBaselineRefSchema })]);
export type LocalStartResponse = z.infer<typeof localStartResponseSchema>;

export const relayPlanSchema = z.strictObject({
  runBudgetProtocol: z.literal(1).optional(),
  bundleVersion: id, bundleHash: z.string().regex(/^[a-f0-9]{64}$/), relayVersion: id,
  calls: z.array(z.strictObject({ routeId: id, model: id, calls: count(512), maxInputBytes: count(PLANNED_INPUT_BYTES),
    maxInputTokens: count(200_000), maxOutputTokens: count(64_000) })).min(1).max(64)
    .refine(calls => new Set(calls.map(call => call.routeId)).size === calls.length && calls.reduce((sum, call) => sum + call.calls, 0) <= 512),
});
export type RelayPlan = z.infer<typeof relayPlanSchema>;
export const cliRelayReservationRequestSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), jobId: uuid, checkId: uuid, projectId: uuid, plan: relayPlanSchema,
    runBudgetMicro: runBudgetMicroSchema.optional() }),
  z.strictObject({ action: z.literal("reserve"), reservationId: uuid }),
  z.strictObject({ action: z.literal("status"), reservationId: uuid }),
  z.strictObject({ action: z.literal("heartbeat"), reservationId: uuid }),
  z.strictObject({ action: z.literal("fail"), reservationId: uuid, reason: z.enum(FAILURE_REASONS).optional() }),
]);
export type ConsoleRequest = z.infer<typeof cliRelayReservationRequestSchema>;
export type ConsoleCreateInput = Omit<Extract<ConsoleRequest, { action: "create" }>, "action">;
export type ConsoleReserveInput = Omit<Extract<ConsoleRequest, { action: "reserve" }>, "action">;

export const consoleCreatedSchema = z.strictObject({ reservationId: uuid, jobId: uuid, projectId: uuid, checkId: uuid, state: z.literal("quoted") });
export type ConsoleCreated = z.infer<typeof consoleCreatedSchema>;

// Console gates this optional view to CLI 0.4.1 and later because older schemas reject extra keys.
export const runsViewSchema = z.strictObject({
  plan: z.enum(["free", "paid", "internal"]), runsLeft: money.nullable(), runsPerPeriod: money.nullable(),
  period: z.enum(["month", "billing_period"]).nullable(), runsLeftToday: money.nullable(), dailyLimit: money.nullable(),
  resetsAt: z.string().nullable(), planUrl: z.string(),
});
export type RunsView = z.infer<typeof runsViewSchema>;

/**
 * The console adds this sentence to the saved receipt and status of an account's last run for CLIs from 0.4.2.
 * The CLI prints its own runs line, so it accepts the sentence and does not repeat it; a strict schema without it
 * discarded the saved receipt, so CI reported no findings and no comparison for a paid run (CI-16).
 */
const runNoticeSchema = z.string().min(1).max(4096);

export const consoleStatusSchema = z.strictObject({
  reservationId: uuid, checkId: uuid, projectId: uuid,
  state: z.enum(["quoted", "reserved", "closing", "closed", "expired"]),
  settlement: z.enum(["unheld", "held", "charged", "released"]),
  reason: z.enum(["service_failure", "required_failure", "authorization_refused", "our_deadline_failure",
    "findings_saved", "required_delivered", "no_required_delivery"]).nullable(),
  uploadState: z.enum(["saved", "missing"]), analysisId: uuid.optional(), findingIds: z.array(uuid).max(RESULT_CHECK_LIMITS.findings).optional(),
  findings: numberedFindingsSchema.optional(), ci: ciResultSchema.optional(),
  newFindingIds: z.array(uuid).max(RESULT_CHECK_LIMITS.findings).optional(),
  fixedFindingIds: z.array(uuid).max(RESULT_CHECK_LIMITS.findings).optional(),
  runs: runsViewSchema.optional(), runNotice: runNoticeSchema.optional(),
  quoteId: z.string().min(1).max(256).optional(), priceMicro: money.nullable(), providerBudgetMicro: money,
  expiresAt: z.iso.datetime(), absoluteExpiresAt: z.iso.datetime().nullable(),
  deadlineClassification: z.enum(["caller_timeout", "our_deadline_failure"]).nullable(),
}).refine(value => value.uploadState === "saved"
  ? value.analysisId !== undefined && value.findingIds !== undefined
  : value.analysisId === undefined && value.findingIds === undefined && value.findings === undefined)
  .refine(matchingFindingNumbers);
export type ConsoleStatus = z.infer<typeof consoleStatusSchema>;
export const consoleReservationSchema = consoleStatusSchema.safeExtend({ reservationToken: z.string().min(1).max(256),
  quoteId: z.string().min(1).max(256) });
export type ConsoleReservation = z.infer<typeof consoleReservationSchema>;
/**
 * One findingId per payload finding, in payload order; optional findings maps those ids to project sequences in any order.
 * Console must send findings in intake replies and saved status (including seq in status) only when
 * x-counterfact-cli-version is 0.2.5 or later: older CLIs use strict schemas and reject these fields after a paid save.
 */
export const consoleIntakeResultSchema = z.strictObject({
  checkId: uuid, projectId: uuid, analysisId: uuid, findingIds: z.array(uuid).max(RESULT_CHECK_LIMITS.findings),
  findings: numberedFindingsSchema.optional(), ci: ciResultSchema.optional(),
  newFindingIds: z.array(uuid).max(RESULT_CHECK_LIMITS.findings).optional(),
  fixedFindingIds: z.array(uuid).max(RESULT_CHECK_LIMITS.findings).optional(),
  settlement: z.enum(["unheld", "held", "charged", "released"]).optional(), runNotice: runNoticeSchema.optional(),
}).refine(matchingFindingNumbers);
export type ConsoleIntakeResult = z.infer<typeof consoleIntakeResultSchema>;

const payload = z.strictObject({
  checkId: z.uuid(), projectId: z.uuid(), reservationId: uuid.optional(),
  addToAnalysisId: uuid.optional(),
  ci: z.strictObject({ absentSiteIndexes: z.array(money).max(1000)
    .refine(indexes => new Set(indexes).size === indexes.length) }).optional(),
  coverage: z.strictObject({ skippedFiles: z.array(z.strictObject({ path: localStartPath,
    reason: publicReportSchema.shape.refusedFiles.element.shape.reason })),
    readPaths: z.array(localStartPath) }).optional(),
  findingAssessments: z.array(z.strictObject({ fingerprint: z.string().max(8192), support: z.enum(["complete", "incomplete"]),
    confidence: z.enum(["sure", "not sure"]), weak: z.boolean(), reason: z.string().max(4096) })).optional(),
  agent: z.strictObject({
    repository: text.max(4096), commit: z.string().regex(/^(?:[a-f\d]{40}|[a-f\d]{64})$/i).nullable(),
    files: z.array(z.strictObject({ path: text.max(4096), hash: z.string().regex(/^[a-f\d]{64}$/i) })).min(1),
  }),
  architecture: projectArchitectureSchema.optional(),
  findings: z.array(localFindingSchema), bundleVersion: text.max(128), relayVersion: text.max(128), counterfactLocalVersion: text.max(128),
}).refine(validIntakeText);

// Original JSON size is checked before a shared schema can trim text or apply defaults.
export const localFindingsPayloadSchema = z.unknown().refine(value => {
  try {
    const json = JSON.stringify(value);
    return typeof json === "string" && Buffer.byteLength(json, "utf8") <= LOCAL_FINDINGS_BODY_LIMIT;
  } catch { return false; }
}).pipe(payload);
export type LocalFindingsPayload = z.infer<typeof localFindingsPayloadSchema>;

// Resending requires the original reservation; ordinary intake keeps its strict shape.
export const localFindingsResendPayloadSchema = payload.safeExtend({ reservationId: uuid, lateResend: z.literal(true) });
