import { z } from "zod";
import { ENGINE_IMPORTS, engineIdentity } from "../bundle/seal/engine";
import { strictAgentProposalSchema } from "../packages/core/src/contracts/agent-proposal";
import { parseAnalysisSize, type AnalysisSize } from "../packages/core/src/contracts/analysis-size";
import { createBoundedChunkReader, splitBoundedBytes } from "../packages/core/src/contracts/bounded-chunks";
import { executionRequest } from "../packages/core/src/contracts/execution-request";
import { publicReportSchema } from "../packages/core/src/contracts/public-report-schema";
import type { ProcessOwners } from "./engine-process-state";
import { engineChunkDefaults, engineResultChunkLimits } from "../contract/analysis-limits";

// The current sealed program measures 2,253,173 bytes; text data measures 104,173.
// These independent allowances also bound allocation before private evaluation.
const limits = (totalBytes: number) => Object.freeze({ ...engineChunkDefaults, totalBytes });
export const engineInstructions = z.strictObject({ templates: z.record(z.string(), z.string()), descriptions: z.record(z.string(), z.string()) });
export const engineAnswerFormats = z.array(z.string().min(1).max(128)).min(1).max(256).refine(names => new Set(names).size === names.length);
const analysisSize = z.custom<AnalysisSize>(value => {
  try { parseAnalysisSize(value); return true; } catch { return false; }
});
export const processOwners: ProcessOwners = Object.freeze({ executionRequest, engineIdentity,
  imports: z.array(z.enum(ENGINE_IMPORTS)).refine(names => names.every((name, i) => i === 0 || names[i - 1] < name)),
  report: publicReportSchema, proposal: strictAgentProposalSchema, analysisSize,
  // The host validates the particular answer format before it reaches this JSON transport.
  modelAnswer: z.json(),
  initialization: Object.freeze({ program: limits(4 * 1024 * 1024), instructions: limits(256 * 1024), answerFormats: limits(16 * 1024) }),
  resultChunks: engineResultChunkLimits,
  replyChunks: Object.freeze({ prepare: limits(8 * 1024 * 1024), list: limits(1024 * 1024), read: limits(16 * 1024 * 1024), model: limits(8 * 1024 * 1024) }),
});
export const processChunks = Object.freeze({ createBoundedChunkReader, splitBoundedBytes });
