import { fileAnalysisPlanSchema } from "./analysis-planning";
import { z } from "zod";
import { callRefusalReason } from "./call-refusal";
import { costCurveCommandSchema, costCurveAnswerSchema, type CostCurveCommand, type CostCurveAnswer } from "./cost-curve";
import type { Duplex } from "node:stream";
import type { CoreSettings } from "../settings";
import type { AgentProposal } from "./agent-proposal";
import type { ExecutionRequest } from "./requests";
import { analysisContextSchemas, type PreparationContext } from "./analysis-context";
import { agentChoiceSchema } from "./agent-choice";
import { plannedCallDescriptionSchema } from "./planned-call-description";
import { boundedChunkSchemas, chunkSchema, type ChunkLimits } from "./bounded-chunks";
import { analysisFailureCode, analysisFile, analysisManifest, analysisSettings, checkFixSelection, checkFixReport, type CheckFixSelection, type CheckFixReport, type AnalysisManifest } from "./relay-analysis";
import { readRefusal, type PublicReport } from "./public-report-schema";
import type { AnalysisPhase } from "./state";
import type { AnalysisSize } from "../conventions/analysis-fit";

export const ENGINE_PROCESS_FRAME_BYTES = 2 * 1024 * 1024;
const count = z.number().int().nonnegative().safe();
const requestId = count.positive();
const stream = z.enum(["program", "instructions", "answerFormats"]);
const progressCodes = ["pending_estimate", "fetching_files", "mapping", "inspecting", "explaining_sources", "structuring", "persisting"] as const satisfies readonly AnalysisPhase[];
const progressCode = z.enum(progressCodes);
export type EngineInitializationLimits = Readonly<Record<z.infer<typeof stream>, ChunkLimits>>;

/** Byte framing, lifecycle, operation order and RPC correlation are adopted separately. */
export function engineProcessSchemas<I extends z.ZodType, A extends z.ZodType>(owners: {
  executionRequest: z.ZodType<ExecutionRequest>;
  engineIdentity: I;
  imports: z.ZodType<string[]>;
  report: z.ZodType<PublicReport>;
  modelAnswer: A;
  proposal: z.ZodType<AgentProposal>;
  analysisSize: z.ZodType<AnalysisSize>;
  initialization: EngineInitializationLimits;
  resultChunks: ChunkLimits;
  replyChunks: Readonly<Record<"prepare" | "list" | "read" | "model", ChunkLimits>>;
}) {
  const context = analysisContextSchemas(owners);
  const initialization = { program: boundedChunkSchemas(owners.initialization.program),
    instructions: boundedChunkSchemas(owners.initialization.instructions), answerFormats: boundedChunkSchemas(owners.initialization.answerFormats) };
  const results = boundedChunkSchemas(owners.resultChunks);
  const replies = { prepare: boundedChunkSchemas(owners.replyChunks.prepare), list: boundedChunkSchemas(owners.replyChunks.list),
    read: boundedChunkSchemas(owners.replyChunks.read), model: boundedChunkSchemas(owners.replyChunks.model) };
  const loadBegin = z.strictObject({ type: z.literal("load_begin"), requestId, identity: owners.engineIdentity,
    imports: owners.imports, stream, header: initialization.program.header.or(initialization.instructions.header).or(initialization.answerFormats.header) })
    .refine(value => initialization[value.stream].header.safeParse(value.header).success);
  const loadChunk = z.union([
    initialization.program.chunk.safeExtend({ type: z.literal("load_chunk"), requestId, stream: z.literal("program") }),
    initialization.instructions.chunk.safeExtend({ type: z.literal("load_chunk"), requestId, stream: z.literal("instructions") }),
    initialization.answerFormats.chunk.safeExtend({ type: z.literal("load_chunk"), requestId, stream: z.literal("answerFormats") }),
  ]);
  const loadEnd = z.strictObject({ type: z.literal("load_end"), requestId, stream, streamId: chunkSchema.shape.streamId });
  const ready = z.strictObject({ type: z.literal("ready") });
  const ordinaryPrepare = z.strictObject({ type: z.literal("prepare"), requestId, settings: analysisSettings,
    context: context.preparationContext, manifest: analysisManifest, costCurve: costCurveCommandSchema.optional() });
  const prepare = z.union([ordinaryPrepare, ordinaryPrepare.omit({ costCurve: true }).extend(checkFixSelection.shape)]);
  const preparedOutcome = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("ready"), calls: z.array(plannedCallDescriptionSchema),
      finalFiles: context.finalFiles, analysisSize: context.analysisSize, membership: context.membership, proposalOmissions: context.proposalOmissions }),
    z.strictObject({ kind: z.literal("agent_choice"), choice: agentChoiceSchema, proposalOmissions: context.proposalOmissions }),
    z.strictObject({ kind: z.literal("proposal_refused"), proposalOmissions: context.proposalOmissions }),
    z.strictObject({ kind: z.literal("file_plan"), plan: fileAnalysisPlanSchema }),
    z.strictObject({ kind: z.literal("ci_setup"), agents: context.ciSetupAgents }),
  ]);
  const prepared = z.strictObject({ type: z.literal("prepared"), requestId, prepared: preparedOutcome });
  const run = z.strictObject({ type: z.literal("run"), requestId, findingsOnly: z.boolean() });
  const result = z.strictObject({ type: z.literal("result"), requestId, report: z.union([owners.report, checkFixReport, costCurveAnswerSchema]) });
  const chunkReply = { type: z.literal("result_chunk"), requestId, stream: z.literal("result") };
  const runChunk = results.chunk.safeExtend({ ...chunkReply, operation: z.literal("run") });
  const prepareChunk = replies.prepare.chunk.safeExtend({ ...chunkReply, operation: z.literal("prepare") });
  const listChunk = replies.list.chunk.safeExtend({ ...chunkReply, operation: z.literal("list") });
  const readChunk = replies.read.chunk.safeExtend({ ...chunkReply, operation: z.literal("read") });
  const modelChunk = replies.model.chunk.safeExtend({ ...chunkReply, operation: z.literal("model") });
  const resultChunk = z.discriminatedUnion("operation", [runChunk, prepareChunk, listChunk, readChunk, modelChunk]);
  const list = z.strictObject({ type: z.literal("list"), requestId, cursor: z.string().min(1).max(256).nullable() });
  const read = z.strictObject({ type: z.literal("read"), requestId, files: z.array(analysisFile).min(1)
    .refine(files => new Set(files.map(file => file.id)).size === files.length) });
  const model = z.strictObject({ type: z.literal("model"), requestId,
    logicalCallId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/), request: owners.executionRequest, retry: count });
  const clock = z.strictObject({ type: z.literal("clock"), requestId });
  const progress = z.strictObject({ type: z.literal("progress"), code: progressCode });
  const readOutcome = z.strictObject({ id: analysisFile.shape.id, text: z.string().nullable(), bytesRead: count, refusal: readRefusal.optional() })
    .refine(value => value.text === null || value.refusal === undefined && new TextEncoder().encode(value.text).byteLength === value.bytesRead);
  const reply = z.discriminatedUnion("operation", [
    z.strictObject({ type: z.literal("reply"), requestId, operation: z.literal("list"), manifest: analysisManifest }),
    z.strictObject({ type: z.literal("reply"), requestId, operation: z.literal("read"), files: z.array(readOutcome).min(1)
      .refine(files => new Set(files.map(file => file.id)).size === files.length) }),
    z.strictObject({ type: z.literal("reply"), requestId, operation: z.literal("model"), answer: owners.modelAnswer }),
    z.strictObject({ type: z.literal("reply"), requestId, operation: z.literal("clock"), elapsedMs: z.number().nonnegative().finite() }),
  ]);
  const refused = z.strictObject({ type: z.literal("refused"), requestId,
    operation: z.enum(["prepare", "run", "list", "read", "model", "clock"]), code: analysisFailureCode, refusalReason: callRefusalReason.optional() });
  const hostRefused = refused.refine(value => value.operation !== "prepare" && value.operation !== "run");
  const childRefused = refused.refine(value => value.operation === "prepare" || value.operation === "run");
  const toChild = processFrame(z.union([loadBegin, loadChunk, loadEnd, prepare, run, reply, hostRefused, listChunk, readChunk, modelChunk]));
  const fromChild = processFrame(z.union([ready, prepared, result, runChunk, prepareChunk, list, read, model, clock, progress, childRefused]));
  const message = z.union([toChild, fromChild]);
  return { loadBegin, loadChunk, loadEnd, ready, prepare, preparedOutcome, prepared, run, result, resultChunk,
    list, read, model, clock, progress, reply, refused, toChild, fromChild, message };
}

function processFrame<T extends z.ZodType>(schema: T) {
  return z.unknown().refine(value => {
    try {
      const json = JSON.stringify(value);
      return typeof json === "string" && new TextEncoder().encode(json).byteLength <= ENGINE_PROCESS_FRAME_BYTES;
    } catch { return false; }
  }).pipe(schema);
}

export type EnginePrepared = z.infer<ReturnType<typeof engineProcessSchemas>["preparedOutcome"]>;
export type EngineToChild<I, A> = z.infer<ReturnType<typeof engineProcessSchemas<z.ZodType<I>, z.ZodType<A>>>["toChild"]>;
export type EngineFromChild<I, A> = z.infer<ReturnType<typeof engineProcessSchemas<z.ZodType<I>, z.ZodType<A>>>["fromChild"]>;

export interface ConfinedSession {
  prepare(input: { settings: CoreSettings; context: PreparationContext; manifest: AnalysisManifest }
    & ({ operation?: undefined; costCurve?: CostCurveCommand } | CheckFixSelection)): Promise<EnginePrepared>;
  run(options: { findingsOnly: boolean }): Promise<PublicReport | CheckFixReport | CostCurveAnswer>;
  cancel(): Promise<void>;
  close(): Promise<void>;
}
export interface AsyncEngineSpawner {
  spawn(options?: { signal?: AbortSignal; deadlineMs?: number }): Promise<ConfinedEngine>;
  close(): Promise<void>;
}
export interface ConfinedEngine {
  readonly id: number;
  readonly pid: number;
  readonly channel: Duplex;
  close(): Promise<void>;
}
