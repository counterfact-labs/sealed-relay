import { fileAnalysisPlanSchema } from "./analysis-planning";
import { z } from "zod";
import { RelayFrameSizeError, StructuredOutputError, RelayProtocolError, ModelDeclinedError } from "./model-errors";
import { analysisSourcePath, analysisSourceHash, analysisSourceCommit } from "./analysis-source";
import type { CoreSettings, JobSettings } from "../settings";
import { costCurveCommandSchema, costCurveAnswerSchema, type CostCurveCommand, type CostCurveAnswer } from "./cost-curve";
import { readRefusal, projectArchitectureSchema, type PublicReport } from "./public-report-schema";
import type { analysisContextSchemas } from "./analysis-context";
import type { agentChoiceSchema } from "./agent-choice";
import type { boundedChunkSchemas } from "./bounded-chunks";
import { checkFixFindingSchema, checkFixVerdictSchema } from "../analysis/check-fix/types";
import { resultWithinLimits } from "./analysis-result-limits";
export { analysisResultLimitFields } from "./analysis-result-limits";
export { SPENDING_LIMIT_NOTICE, publicFinding, publicStructure, publicReportSchema } from "./public-report-schema";
export type { PublicFinding, PublicStructure, PublicReport } from "./public-report-schema";
export { projectPublicFinding, projectPublicReport, unredactedAnswer } from "./public-report";

// Saved runs include placement; model envelopes contain only analysis choices. Connection data has a different owner.
export const ANALYSIS_SETTING_NAMES = Object.freeze([
  "CF_SKIPPED_FILES", "CF_REQUEST_ESTIMATES", "CF_ARCHIVE_LIMITS", "CF_REQUEST_FRAME_BUDGET", "CF_HISTORY_CONTEXT",
  "CF_RAISED_READ_LIMITS", "CF_AUTO_SPLIT", "CF_CROSS_FOLDER_AGENTS", "CF_ANALYSIS_LIMITS_PREVIOUS",
  "CF_MECHANICAL_CHECKS", "CF_MULTI_PASS", "CF_SPLIT_CHECK", "CF_FINDING_CHECK", "CF_SOURCE_NOTES", "CF_SOURCE_NOTES_VALID", "CF_PARALLEL_PASSES", "CF_PASS_CONCURRENCY",
  "CF_PARALLEL_SCOPE_CHECK", "CF_FINDING_QUALITY", "CF_FINDING_FULL_CONTEXT", "CF_FINDING_PRECISION_RULES", "CF_PROMPT_AGREE",
  "CF_FINDING_SECOND_OPINION", "CF_FINDING_RANKING", "CF_FINDING_SEMANTIC_MATCHING", "CF_FINDING_CODE_INPUTS", "CF_FINDING_TOOL_RECALL",
  "CF_FINDING_RECALL", "CF_FINDING_RECALL_VARIANT", "CF_FINDING_SECOND_OPINION_MODEL", "CF_FINDING_SECOND_OPINION_PROVIDER",
  "CF_FIX_RULE_REUSE", "CF_FIX_EXPECTED_OUTCOME", "CF_UNTRUSTED_CONTENT_CHECK", "CF_FINDING_BETTER_AS_CODE", "CF_CODE_AGENTS", "CF_CODE_AGENTS_MODEL",
  "CF_FINDING_DEDUPE", "CF_ANALYSIS_IMPORTED_AGENTS", "CF_RECALL_SIGNALS", "CF_READING_NOTE_AGENT_ONLY", "CF_SPLIT_HELPER_TOOLS",
  "CF_CODE_SCAN_PRIORITY", "CF_CODE_PROMPT_LOADERS", "CF_CODE_PROMPT_FUNCTIONS", "CF_CODE_PROMPT_SENT", "CF_READING_PRIORITY", "CF_LOCAL_SYMLINK_GUARD", "CF_IMPORT_EXAMPLE_FILTER", "CF_IMPORT_OUTSIDE_LOADERS", "CF_SECRET_SCAN", "CF_RESPECT_GITIGNORE", "CF_AGENT_HIDDEN_DIRS",
  "CF_IMPORT_COVERAGE", "CF_IMPORT_FRAMEWORK_GRAPH", "CF_IMPORT_LEXICAL_FACTS", "CF_IMPORT_PROMPT_FIELDS", "CF_IMPORT_YAML_FLOW_LISTS", "CF_IMPORT_MANIFEST", "CF_IMPORT_SCOPED_SCAN", "CF_IMPORT_SCOPES", "CF_IMPORT_AGENT_PAGES",
  "CF_IMPORT_INCLUDE_EXAMPLES", "CF_IMPORT_WEAK_CODE_FALLBACK", "CF_FILE_SCOPE", "CF_SCOPE_CHOICES", "CF_FOLDER_PARTS", "CF_PART_FILES", "CF_LOCAL_IMPORT_RESOLUTION", "CF_PYTHON_SRC_IMPORTS", "CF_MULTI_ENTRY",
  "CF_IMPORT_GUIDES_AS_PROMPT", "CF_FOLDER_AGENT_OWNERSHIP", "CF_CONFIGURATION_GUIDE_PROMPT", "CF_CHOOSE_AGENT", "CF_IMPORT_PROPOSAL", "CF_PROPOSAL_FILES", "CF_LOCAL_COMMITTED_ONLY", "CF_LOCAL_BATCH_BLOBS", "CF_SECRET_PREFLIGHT", "CF_SECRET_TEST_SKIP", "CF_LOCAL_GITIGNORE_OUTPUT", "CF_LOCAL_ARCHITECTURE",
  "CF_REFUSE_TOO_LARGE", "CF_COST_FINDINGS", "CF_COST_CURVE", "CF_FINDING_AUDIENCE", "CF_NOT_ACTIVE_GROUP", "CF_IMPORT_LAYOUTS", "CF_DISCOVERY_SKILLS", "CF_IMPORT_CALLS", "CF_PROMPT_CACHE", "CF_MODEL_READER", "CF_LEGACY_TOOL_LISTS", "CF_RESULT_SAFETY_CHECK", "CF_RELAY_ANALYSIS",
  "CF_CHECK_FIX", "CF_WHAT_CHANGED", "CF_FINDING_DECLINE", "CF_REPOSITORY_PROJECTS", "CF_REPOSITORY_FILE_IDENTITY",
  "CF_DEFINITION_PARTS", "CF_FINDING_NAME_GROUNDING", "CF_MODEL_DECLINED_MESSAGE", "CF_MERGED_FINDING_WORDING", "CF_CI_FILE_PICKING", "CF_ANALYSIS_COMPLETENESS",
] as const);

// Upload checks and local output choices run only in the CLI.
// Cost workflows use their own authenticated command contract instead of generic engine settings.
// Saved client choices stay outside relay settings so older signed envelopes remain valid.
const engineSettingNames = ANALYSIS_SETTING_NAMES.filter(name => name !== "CF_ARCHIVE_LIMITS" && name !== "CF_RESULT_SAFETY_CHECK"
  && name !== "CF_LOCAL_COMMITTED_ONLY" && name !== "CF_LOCAL_BATCH_BLOBS" && name !== "CF_SECRET_PREFLIGHT" && name !== "CF_SECRET_TEST_SKIP" && name !== "CF_LOCAL_GITIGNORE_OUTPUT" && name !== "CF_LOCAL_ARCHITECTURE"
  && name !== "CF_COST_CURVE" && name !== "CF_ANALYSIS_COMPLETENESS"
  && name !== "CF_FILE_SCOPE" && name !== "CF_SCOPE_CHOICES" && name !== "CF_LOCAL_IMPORT_RESOLUTION" && name !== "CF_PYTHON_SRC_IMPORTS" && name !== "CF_MULTI_ENTRY" && name !== "CF_RELAY_ANALYSIS"
  && name !== "CF_CHECK_FIX" && name !== "CF_WHAT_CHANGED" && name !== "CF_FINDING_DECLINE");
// Preparation settings cross the session, while model requests keep their existing vocabulary.
const requestSettingNames = engineSettingNames.filter(name => name !== "CF_ANALYSIS_LIMITS_PREVIOUS" && name !== "CF_FIX_RULE_REUSE" && name !== "CF_CODE_SCAN_PRIORITY" && name !== "CF_RAISED_READ_LIMITS" && name !== "CF_AUTO_SPLIT" && name !== "CF_CROSS_FOLDER_AGENTS"
  && name !== "CF_FOLDER_PARTS" && name !== "CF_SKIPPED_FILES" && name !== "CF_PART_FILES" && name !== "CF_REQUEST_ESTIMATES" && name !== "CF_REQUEST_FRAME_BUDGET" && name !== "CF_IMPORT_OUTSIDE_LOADERS" && name !== "CF_SECRET_SCAN" && name !== "CF_RESPECT_GITIGNORE" && name !== "CF_AGENT_HIDDEN_DIRS" &&
  name !== "CF_IMPORT_COVERAGE" && name !== "CF_IMPORT_FRAMEWORK_GRAPH" && name !== "CF_IMPORT_LEXICAL_FACTS" && name !== "CF_IMPORT_PROMPT_FIELDS" && name !== "CF_IMPORT_YAML_FLOW_LISTS" && name !== "CF_IMPORT_MANIFEST" && name !== "CF_IMPORT_SCOPED_SCAN" &&
  name !== "CF_REFUSE_TOO_LARGE" && name !== "CF_IMPORT_SCOPES" && name !== "CF_IMPORT_AGENT_PAGES" && name !== "CF_IMPORT_INCLUDE_EXAMPLES" && name !== "CF_IMPORT_WEAK_CODE_FALLBACK" && name !== "CF_IMPORT_GUIDES_AS_PROMPT" && name !== "CF_CONFIGURATION_GUIDE_PROMPT" && name !== "CF_CHOOSE_AGENT"
  && name !== "CF_PROPOSAL_FILES" && name !== "CF_IMPORT_PROPOSAL" && name !== "CF_CI_FILE_PICKING" && name !== "CF_FINDING_AUDIENCE" && name !== "CF_MECHANICAL_CHECKS" && name !== "CF_COST_FINDINGS" && name !== "CF_NOT_ACTIVE_GROUP" && name !== "CF_FINDING_TOOL_RECALL" && name !== "CF_CODE_PROMPT_SENT" && name !== "CF_REPOSITORY_PROJECTS"
  && name !== "CF_MERGED_FINDING_WORDING" && name !== "CF_MODEL_DECLINED_MESSAGE" && name !== "CF_HISTORY_CONTEXT" && name !== "CF_DEFINITION_PARTS" && name !== "CF_FINDING_NAME_GROUNDING" && name !== "CF_SOURCE_NOTES_VALID" && name !== "CF_REPOSITORY_FILE_IDENTITY" && name !== "CF_FOLDER_AGENT_OWNERSHIP");

// Placement and cost experiments never change the identity of a chosen scope or import page.
const identitySettingNames = ANALYSIS_SETTING_NAMES.filter(name => name !== "CF_ANALYSIS_LIMITS_PREVIOUS" && name !== "CF_RELAY_ANALYSIS" && name !== "CF_SECRET_PREFLIGHT" && name !== "CF_SECRET_TEST_SKIP" && name !== "CF_PROPOSAL_FILES" && name !== "CF_COST_CURVE" && name !== "CF_REPOSITORY_PROJECTS" && name !== "CF_LOCAL_BATCH_BLOBS" && name !== "CF_MODEL_DECLINED_MESSAGE" && name !== "CF_ANALYSIS_COMPLETENESS");

export function filterAnalysisSettings(env: CoreSettings, scope: "request" | "saved" | "engine" | "identity" = "request"): CoreSettings {
  const names = scope === "saved" ? ANALYSIS_SETTING_NAMES : scope === "identity" ? identitySettingNames : scope === "engine" ? engineSettingNames : requestSettingNames;
  return Object.freeze(Object.fromEntries(names.flatMap(name => {
    if (!Object.hasOwn(env, name)) return [];
    const value = env[name];
    return value === undefined ? [] : [[name, value]];
  })));
}

export const requestAnalysisSettings = z.partialRecord(z.enum(requestSettingNames), z.string());

export const analysisSettings = z.partialRecord(z.enum(engineSettingNames), z.string());

export { RESULT_CHECK_LIMITS, RESULT_CHECK_FREE_TEXT_BYTES, validIntakeText,
  resultCheckFinding, resultCheckFindings } from "./intake-finding";

import { ANALYSIS_PROTOCOL, DECLARED_ANALYSIS_PROTOCOL, analysisCapabilitiesV2 } from "./analysis-protocol";
export { ANALYSIS_PROTOCOL, DECLARED_ANALYSIS_PROTOCOL, analysisCapabilities } from "./analysis-protocol";
const string = z.string();
const count = z.number().int().nonnegative().safe();
const line = z.number().int().positive().safe();
export const analysisFailureCode = z.enum(["bad_request", "folder_too_large", "unavailable", "reservation", "leak_refused", "cancelled", "relay_frame_too_large", "model_answer_invalid", "relay_protocol_invalid", "model_declined"]);
export type AnalysisFailureCode = z.infer<typeof analysisFailureCode>;

export function analysisCallFailureCode(code: string): AnalysisFailureCode {
  const parsed = analysisFailureCode.safeParse(code);
  return parsed.success ? parsed.data : "unavailable";
}

/** Both session failure frames use the same declared client support; internal errors keep their cause. */
export function analysisClientFailureCode(code: string, settings: CoreSettings): AnalysisFailureCode {
  const failure = analysisCallFailureCode(code);
  return failure === "model_declined" && settings.CF_MODEL_DECLINED_MESSAGE !== "1" ? "unavailable" : failure;
}

/** Internal stages tag only public categories; transport boundaries never expose exception details. */
export function analysisFailure(code: AnalysisFailureCode) {
  if (code === "relay_frame_too_large") return new RelayFrameSizeError();
  if (code === "model_answer_invalid") return new StructuredOutputError();
  if (code === "relay_protocol_invalid") return new RelayProtocolError();
  if (code === "model_declined") return new ModelDeclinedError();
  return Object.assign(new Error(code), { code });
}
export const ANALYSIS_DATA_FRAME_BYTES = 1024 * 1024;
const version = string.min(1).max(128);
const id = string.regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/);
const hash = analysisSourceHash;
const identity = { protocol: z.literal(ANALYSIS_PROTOCOL), analysisId: z.uuid(), nonce: string.min(16).max(256),
  bundleVersion: version, engineVersion: version };

// Check original JSON bytes before parsing; escapes and multibyte text also consume frame space.
function dataFrame<T extends z.ZodType>(schema: T) {
  return z.unknown().refine(value => {
    try {
      const json = JSON.stringify(value);
      return typeof json === "string" && new TextEncoder().encode(json).byteLength <= ANALYSIS_DATA_FRAME_BYTES;
    } catch { return false; }
  }).pipe(schema);
}
// These are wire coordinates, not permission to open a file. The local reader owns admission.
export const analysisFile = z.strictObject({ id, path: analysisSourcePath, size: count, hash });
const files = z.array(analysisFile).refine(values => new Set(values.map(file => file.id)).size === values.length
  && new Set(values.map(file => file.path)).size === values.length);
export const analysisManifest = z.strictObject({ snapshot: hash, commit: analysisSourceCommit,
  files, entriesVisited: count.optional(), truncated: z.boolean().optional(), complete: z.boolean(), cursor: string.min(1).max(256).optional() }).refine(value => value.complete ? value.cursor === undefined : value.cursor !== undefined);
export const analysisIdentity = z.strictObject(identity);
export const analysisCancel = analysisIdentity;
const byteRange = z.strictObject({ startByte: count, endByte: count }).refine(value => value.endByte > value.startByte);
const lineRange = z.strictObject({ startLine: line, endLine: line }).refine(value => value.endLine >= value.startLine);
export const analysisNeedFiles = dataFrame(z.strictObject({ ...identity, type: z.literal("need_files"), sequence: count,
  reads: z.array(z.strictObject({ id, range: z.union([byteRange, lineRange]) })).min(1) }));
export const analysisNeedListing = dataFrame(z.strictObject({ ...identity, type: z.literal("need_listing"), sequence: count,
  cursor: string.min(1).max(256).nullable() }));
export const analysisAdvance = dataFrame(z.discriminatedUnion("type", [
  z.strictObject({ ...identity, type: z.literal("files"), sequence: count, files: z.array(z.union([
    z.strictObject({ id, startByte: count, text: string, complete: z.boolean(), hash }), z.strictObject({ id, refused: readRefusal }),
  ])).min(1) }),
  z.strictObject({ ...identity, type: z.literal("listing"), sequence: count, manifest: analysisManifest }),
  z.strictObject({ ...identity, type: z.literal("reservation"), sequence: count,
    reservationId: z.uuid(), reservationToken: string.min(1).max(256) }),
  z.strictObject({ ...identity, type: z.literal("next"), sequence: count, stream: z.enum(["plan", "result"]), chunk: line }),
  // A recorded receipt alone cannot show that its HTTP acknowledgment reached the customer.
  z.strictObject({ ...identity, type: z.literal("delivery"), sequence: count, callId: z.uuid(), attemptId: z.uuid().nullable() }),
  z.strictObject({ ...identity, type: z.literal("chunk"), sequence: count, callId: z.uuid(), attemptId: z.uuid(), chunk: line }),
]));
const chunk = { chunk: count, chunks: line };
export type AnalysisStart = AnalysisStartV2;
export type AnalysisManifest = z.infer<typeof analysisManifest>;
export type AnalysisAdvance = z.infer<typeof analysisAdvance>;
export type AnalysisResult = z.infer<DeclaredSchemas<unknown>["finalResult"]>;

/** Correlation only; reservation and delivery authority have separate owners. */
export function sameIdentity(left: AnalysisIdentity, right: AnalysisIdentity): boolean {
  return left.protocol === right.protocol && left.analysisId === right.analysisId && left.nonce === right.nonce
    && left.bundleVersion === right.bundleVersion && left.engineVersion === right.engineVersion;
}

/** Readers echo the ask locally; each wire reply advances the shared session once. */
export function analysisReaderContinuation(ask: z.infer<typeof analysisNeedFiles> | z.infer<typeof analysisNeedListing>) {
  return { type: ask.type === "need_files" ? "files" as const : "listing" as const, sequence: ask.sequence + 1 };
}

type AnalysisStreamChunk = Extract<AnalysisResponse<unknown>, { type: "plan_chunk" | "result_chunk" }>;
type AnalysisNext = Extract<AnalysisAdvance, { type: "next" }>;

export function analysisNextContinuation(frame: AnalysisStreamChunk): AnalysisNext {
  if (frame.chunk >= frame.chunks - 1) throw analysisFailure("bad_request");
  const { protocol, analysisId, nonce, bundleVersion, engineVersion, stream } = frame;
  const next = analysisAdvance.safeParse({ protocol, analysisId, nonce, bundleVersion, engineVersion,
    type: "next", sequence: frame.sequence + 1, stream, chunk: frame.chunk + 1 });
  if (!next.success || next.data.type !== "next") throw analysisFailure("bad_request");
  return next.data;
}

/** Each response permits one matching continuation; a refusal also closes that opportunity. */
export function expectAnalysisNext(frame: AnalysisStreamChunk): (input: unknown) => void {
  const expected = analysisNextContinuation(frame);
  let consumed = false;
  return input => {
    const used = consumed;
    consumed = true;
    const parsed = analysisAdvance.safeParse(input);
    if (used || !parsed.success || parsed.data.type !== "next" || !sameIdentity(expected, parsed.data)
      || parsed.data.sequence !== expected.sequence || parsed.data.stream !== expected.stream || parsed.data.chunk !== expected.chunk)
      throw analysisFailure("bad_request");
  };
}

// The process and network factories share the same content-free fix selection and report.
export const checkFixSelection = z.strictObject({ operation: z.literal("check_fix"), projectId: id,
  findings: z.array(checkFixFindingSchema).min(1),
  manifest: analysisManifest.refine(value => value.commit !== null && value.complete && value.truncated !== true),
});
export type CheckFixSelection = z.infer<typeof checkFixSelection>;
export const checkFixReport = z.strictObject({ operation: z.literal("check_fix"),
  checkFix: z.array(checkFixVerdictSchema), notices: z.array(string) });
export type CheckFixReport = z.infer<typeof checkFixReport>;
export const checkFixAnalysisResult = z.strictObject({ ...identity, type: z.literal("result"),
  finalFiles: files, ...checkFixReport.shape });
export type CheckFixAnalysisStart = z.infer<DeclaredSchemas<unknown>["checkFixStart"]>;
export type CheckFixAnalysisResult = z.infer<typeof checkFixAnalysisResult>;

// Failed paid attempts need response sequencing, but never a customer-delivery confirmation.
export const analysisCallFailure = dataFrame(z.strictObject({ ...identity, type: z.literal("call_failed"), sequence: count,
  callId: z.uuid(), attemptId: z.uuid().nullable(), code: analysisFailureCode }));
export type AnalysisCallFailure = z.infer<typeof analysisCallFailure>;

// Existing billing and delivery owners supply their schemas; the core never duplicates their policies.
export function analysisSealedDeliverySchema(
  owners: { deliveryConfirmation: z.ZodType<{ callId: string; attemptId: string; connectionId: string; challenge: string }> },
) {
  const base64 = string.regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/).min(1)
    .refine(value => !/\s/.test(value));
  const sealedDelivery = dataFrame(z.strictObject({ ...identity, type: z.literal("sealed_delivery"), sequence: count,
    callId: z.uuid(), attemptId: z.uuid(), algorithm: z.literal("AES-256-GCM"), iv: base64.length(16), ...chunk,
    ciphertext: base64, tag: string.regex(/^[A-Za-z0-9+/]{21}[AQgw]==$/).length(24).optional(),
    delivery: z.strictObject({ confirmation: owners.deliveryConfirmation, deadlineMs: line }).optional(),
  }).refine(value => value.chunk < value.chunks && (value.chunk === value.chunks - 1
    ? value.tag !== undefined && value.delivery !== undefined && value.delivery.confirmation.callId === value.callId
      && value.delivery.confirmation.attemptId === value.attemptId
    : value.tag === undefined && value.delivery === undefined)));
  return sealedDelivery;
}

export const resultLimitsSchema = z.strictObject({ version: z.literal(1), serializedBytes: line, freeTextUtf8Bytes: line,
  fields: z.array(z.strictObject({ pointer: string.regex(/^(?:\/(?:[^~/]|~[01])*)+$/),
    kind: z.enum(["string", "array"]), max: line })),
});
export type ResultLimits = z.infer<typeof resultLimitsSchema>;

/** Approved values are supplied by measurement; the canonical result schemas stay the sole shape owner. */
export function boundedAnalysisResultSchemas(
  schemas: { resultBody: z.ZodType<AnalysisResultBody>; finalResult: z.ZodType<AnalysisResult> }, input: unknown,
) {
  let within: (value: unknown) => boolean;
  try { within = resultWithinLimits(resultLimitsSchema.parse(input)); }
  catch { throw analysisFailure("bad_request"); }
  // Count original input before Zod clones or normalizes any part of the report.
  return { resultBody: z.unknown().refine(within).pipe(schemas.resultBody),
    finalResult: z.unknown().refine(within).pipe(schemas.finalResult) };
}

/** Existing owners supply policy schemas; these exports do not select a release or enable a route. */
export function relayAnalysisV2Schemas<P extends z.ZodType>(owners: {
  plan: P;
  deliveryConfirmation: z.ZodType<{ callId: string; attemptId: string; connectionId: string; challenge: string }>;
  context: ReturnType<typeof analysisContextSchemas>;
  choice: typeof agentChoiceSchema;
  report: z.ZodType<PublicReport>;
  planChunks: ReturnType<typeof boundedChunkSchemas>;
  resultChunks: ReturnType<typeof boundedChunkSchemas>;
}) {
  const nextIdentity = { ...identity, protocol: z.literal(DECLARED_ANALYSIS_PROTOCOL) };
  const context = owners.context;
  const ordinaryStart = dataFrame(z.strictObject({ ...nextIdentity, findingsOnly: z.boolean().optional(), costCurve: costCurveCommandSchema.optional(), settings: analysisSettings,
    context: context.preparationContext, manifest: analysisManifest }));
  const checkFixStart = dataFrame(ordinaryStart.out.omit({ costCurve: true }).extend(checkFixSelection.shape));
  const start = dataFrame(z.union([ordinaryStart.out, checkFixStart.out]));
  const cancel = z.strictObject(nextIdentity);
  const advance = dataFrame(z.union([
    ...analysisAdvance.out.options.map(option => option.extend(nextIdentity)),
  ]));
  const ready = z.strictObject({ kind: z.literal("ready"), plan: owners.plan,
    finalFiles: context.finalFiles, analysisSize: context.analysisSize, membership: context.membership, proposalOmissions: context.proposalOmissions });
  const agentChoice = z.strictObject({ kind: z.literal("agent_choice"), choice: owners.choice, proposalOmissions: context.proposalOmissions });
  const proposalRefused = z.strictObject({ kind: z.literal("proposal_refused"), proposalOmissions: context.proposalOmissions });
  const filePlan = z.strictObject({ kind: z.literal("file_plan"), plan: fileAnalysisPlanSchema });
  const ciSetup = z.strictObject({ kind: z.literal("ci_setup"), agents: context.ciSetupAgents });
  const preparationOutcome = z.union([ready, agentChoice, proposalRefused, filePlan, ciSetup]);
  const resultBody = z.strictObject({ finalFiles: context.finalFiles, report: owners.report, membership: context.membership,
    architecture: projectArchitectureSchema.optional() });
  const finalResult = resultBody.extend({ ...nextIdentity, type: z.literal("result") });
  const costResultBody = z.strictObject({ finalFiles: context.finalFiles, costCurve: costCurveAnswerSchema });
  const costFinalResult = costResultBody.extend({ ...nextIdentity, type: z.literal("result") });
  const checkFixFinalResult = checkFixAnalysisResult.extend(nextIdentity);
  const sessionFinalResult = z.union([finalResult, checkFixFinalResult, costFinalResult]);
  const plan = dataFrame(z.strictObject({ ...nextIdentity, type: z.literal("plan"), sequence: count,
    plan: owners.plan, finalFiles: context.finalFiles, analysisSize: context.analysisSize, membership: context.membership, proposalOmissions: context.proposalOmissions }));
  const planProfile = owners.planChunks;
  const resultProfile = owners.resultChunks;
  const planChunk = dataFrame(planProfile.chunk.safeExtend({ ...nextIdentity, type: z.literal("plan_chunk"), sequence: count,
    stream: z.literal("plan") }));
  const resultChunk = dataFrame(resultProfile.chunk.safeExtend({ ...nextIdentity, type: z.literal("result_chunk"), sequence: count,
    stream: z.literal("result") }));
  const sealedDelivery = analysisSealedDeliverySchema(owners);
  const needFiles = dataFrame(analysisNeedFiles.out.extend(nextIdentity));
  const needListing = dataFrame(analysisNeedListing.out.extend(nextIdentity));
  const callFailure = dataFrame(analysisCallFailure.out.extend(nextIdentity));
  const refused = z.strictObject({ ...nextIdentity, type: z.literal("refused"), code: analysisFailureCode });
  const cancelled = z.strictObject({ ...nextIdentity, type: z.literal("cancelled") });
  const response = dataFrame(z.union([needFiles, needListing, plan, sealedDelivery, callFailure, dataFrame(sessionFinalResult),
    planChunk, resultChunk, refused, cancelled,
    z.strictObject({ ...nextIdentity, type: z.literal("agent_choice"), choice: owners.choice, proposalOmissions: context.proposalOmissions }),
    z.strictObject({ ...nextIdentity, type: z.literal("proposal_refused"), proposalOmissions: context.proposalOmissions }),
    z.strictObject({ ...nextIdentity, type: z.literal("file_plan"), plan: fileAnalysisPlanSchema }),
    z.strictObject({ ...nextIdentity, type: z.literal("ci_setup"), agents: context.ciSetupAgents }),
  ]));
  const clientOutcome = z.union([resultBody.extend({ kind: z.literal("result") }), agentChoice, proposalRefused, filePlan, ciSetup]);
  const capabilities = analysisCapabilitiesV2();
  return { start, ordinaryStart, checkFixStart, cancel, advance, needFiles, needListing, ready, preparationOutcome, resultBody, finalResult, costResultBody, costFinalResult, checkFixFinalResult, sessionFinalResult,
    plan, planChunk, resultChunk, sealedDelivery, callFailure, refused, cancelled, response, clientOutcome, capabilities };
}

// Both exports name the same implementation; there is no previous-revision service path.
export const relayAnalysisSchemas = relayAnalysisV2Schemas;

type DeclaredSchemas<Plan> = ReturnType<typeof relayAnalysisV2Schemas<z.ZodType<Plan>>>;
export type AnalysisStartV2 = z.infer<DeclaredSchemas<unknown>["start"]>;
export type AnalysisAdvanceV2 = z.infer<DeclaredSchemas<unknown>["advance"]>;
export type AnalysisIdentity = z.infer<DeclaredSchemas<unknown>["cancel"]>;
export type PreparationOutcome<Plan> = z.infer<DeclaredSchemas<Plan>["preparationOutcome"]>;
export type AnalysisResultBody = z.infer<DeclaredSchemas<unknown>["resultBody"]>;
export type AnalysisResponse<Plan> = z.infer<DeclaredSchemas<Plan>["response"]>;
export type AnalysisClientOutcome = z.infer<DeclaredSchemas<unknown>["clientOutcome"]>;

export interface AnalysisSession<Plan> {
  start(input: AnalysisStartV2): Promise<AnalysisResponse<Plan>>;
  advance(input: AnalysisAdvanceV2): Promise<AnalysisResponse<Plan>>;
  cancel(input: AnalysisIdentity): Promise<void>;
  close(): Promise<void>;
}

// The application supplies its existing captured reader type; core never imports a root adapter.
export interface AnalysisClient<Plan, Files> {
  run(input: { start: AnalysisStartV2; reader: Files;
    reserve: (prepared: Omit<Extract<PreparationOutcome<Plan>, { kind: "ready" }>, "kind">) => Promise<{
      reservationId: string; reservationToken: string;
    }>;
    signal?: AbortSignal;
  }): Promise<AnalysisClientOutcome>;
  runCostCurveSession(input: Parameters<AnalysisClient<Plan, Files>["run"]>[0] & {
    command: CostCurveCommand; savedSettings: JobSettings; signal: AbortSignal;
  }): Promise<CostCurveAnswer>;
}
