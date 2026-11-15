import { prepareRelayPlanFromCalls } from "../adapters/relay-plan";
import type { InstructionRegistry } from "../bundle/seal/serialise";
import { relayPlanSchema } from "../contract/console";
import { matchAnalysisRelease, type EnginePin } from "../contract/engine";
import { deliveryConfirmation } from "../contract/messages";
import { analysisContextSchemas } from "../packages/core/src/contracts/analysis-context";
import { agentChoiceSchema } from "../packages/core/src/contracts/agent-choice";
import { boundedChunkSchemas } from "../packages/core/src/contracts/bounded-chunks";
import { relayAnalysisV2Schemas, sameIdentity } from "../packages/core/src/contracts/relay-analysis";
import { processOwners, processChunks } from "./engine-process-profile";
import { createAnalysisSessionFactory } from "./analysis-session";
import { createProductionAnalysisPorts } from "./production-analysis-ports";
import type { AnalysisChannelRuntime, AnalysisSessionPorts } from "./production-runtime-types";
import type { ConfinedSession } from "../packages/core/src/contracts/engine-process";

// Leave envelope room within the network owner's 1 MiB data frame.
export const analysisChunkLimits = Object.freeze({
  plan: Object.freeze({ frameBytes: 1024 * 1024 - 1024, chunkBytes: 64 * 1024, totalBytes: 8 * 1024 * 1024 }),
  result: Object.freeze({ frameBytes: 1024 * 1024 - 1024, chunkBytes: 64 * 1024, totalBytes: processOwners.resultChunks.totalBytes }),
});

/** Signed compatibility is checked once against the same pin that initialized the child host. */
export function createProductionAnalysis(input: { registry: InstructionRegistry; pin: EnginePin; relayVersion: string;
  runtime: { bindAnalysis(ports: AnalysisSessionPorts): Promise<ConfinedSession> }; checkReady(): void }): AnalysisChannelRuntime {
  const bundle = input.registry.bundleMetadata;
  if (!bundle) throw new Error("Analysis release unavailable");
  matchAnalysisRelease(bundle.metadata?.analysis, input.pin, bundle.version);
  const schemas = relayAnalysisV2Schemas({ plan: relayPlanSchema, deliveryConfirmation, context: analysisContextSchemas(processOwners),
    choice: agentChoiceSchema, report: processOwners.report,
    planChunks: boundedChunkSchemas(analysisChunkLimits.plan), resultChunks: boundedChunkSchemas(analysisChunkLimits.result) });
  const create = createAnalysisSessionFactory({ schemas, release: { bundleVersion: bundle.version, engineVersion: input.pin.engineVersion },
    splitBoundedBytes: processChunks.splitBoundedBytes, chunkLimits: analysisChunkLimits, sameIdentity,
    admit: input.checkReady,
    plan: calls => prepareRelayPlanFromCalls({ bundle, relayVersion: input.relayVersion, calls }),
    async open(ports) {
      input.checkReady();
      const sessionPorts = createProductionAnalysisPorts(ports);
      try { return await input.runtime.bindAnalysis(sessionPorts); }
      catch { await sessionPorts.calls.delivery.close().catch(() => {}); throw new Error("Confined analysis unavailable"); }
    },
  });
  return { schemas, create };
}
