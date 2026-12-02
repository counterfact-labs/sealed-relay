import type { ChunkLimits } from "@counterfact-labs/analysis-core/contracts/bounded-chunks";
import type { ResultLimits } from "@counterfact-labs/analysis-core/contracts/relay-analysis";
import { CANDIDATE_RESULT_LIMITS } from "@counterfact-labs/analysis-core/contracts/result-limits";

export type AnalysisLimits = Readonly<{ plan: ChunkLimits; result: ChunkLimits; report: ResultLimits }>;

export const engineChunkDefaults = Object.freeze({ frameBytes: 1024 * 1024, chunkBytes: 64 * 1024 });

// The client's result total must equal the confined child's result ceiling.
export const engineResultChunkLimits = Object.freeze({ ...engineChunkDefaults, totalBytes: 32 * 1024 * 1024 });

// Leave envelope room within the network owner's 1 MiB data frame.
export const analysisChunkLimits = Object.freeze({
  plan: Object.freeze({ ...engineChunkDefaults, frameBytes: engineChunkDefaults.frameBytes - 1024, totalBytes: 8 * 1024 * 1024 }),
  result: Object.freeze({ ...engineChunkDefaults, frameBytes: engineChunkDefaults.frameBytes - 1024, totalBytes: engineResultChunkLimits.totalBytes }),
});

// The CLI accepts exactly the report profile the relay checks results against.
export const analysisLimits: AnalysisLimits = Object.freeze({ ...analysisChunkLimits, report: CANDIDATE_RESULT_LIMITS });
