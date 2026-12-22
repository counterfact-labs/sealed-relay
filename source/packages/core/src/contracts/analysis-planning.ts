import type { AgentProposal } from "./agent-proposal";
import type { CoreSettings } from "../settings";
import { z } from "zod";
import { ANALYSIS_SELECTION_LIMITS } from "./analysis-selection";
import { selectionPathSchema } from "./selection-paths";

const paths = z.array(selectionPathSchema).max(ANALYSIS_SELECTION_LIMITS.files);
export type CiSetupAgent = { name: string; files: AgentProposal["files"] };

/** Engine limit: 200 only when the client opts in to file picking, so older clients keep five. */
export function proposalFileLimit(settings: CoreSettings): number {
  return settings.CF_CI_FILE_PICKING === "1" ? 200 : 5;
}

/** The proposal owner validates names, paths and roles; setup only narrows the file count. */
export function ciSetupAgentsSchema(proposal: z.ZodType<AgentProposal>, settings: CoreSettings = {}) {
  // Transport bound only: the engine applies the per-client limit, and older CLIs keep their own five-file schema.
  const agent = z.strictObject({ name: z.unknown(), files: z.array(z.unknown()).min(1).max(settings.CF_CI_FILE_PICKING === "0" ? 5 : 200) })
    .transform(({ name, files }): unknown => ({ agentName: name, files })).pipe(proposal)
    .transform(({ agentName, files }): CiSetupAgent => ({ name: agentName, files }));
  return z.array(agent).max(1000);
}

export const analysisPlanningSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("ci_setup") }),
  z.strictObject({ kind: z.literal("files"), paths }),
  z.strictObject({ kind: z.literal("folder"), limit: z.enum(["folder_too_large", "plan_over_limit"]),
    refusedCalls: z.array(z.strictObject({ calls: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) })).max(10000).optional() }),
]);
export const fileAnalysisPlanSchema = z.strictObject({
  groups: z.array(z.strictObject({ paths, files: paths, id: z.string().min(1).max(4096).optional() })).max(ANALYSIS_SELECTION_LIMITS.files),
  tooLarge: paths, unavailable: paths,
  missingContext: z.array(z.strictObject({ path: selectionPathSchema, imports: paths })).max(ANALYSIS_SELECTION_LIMITS.files).optional(),
  sharedPaths: paths.optional(),
});
export type AnalysisPlanning = z.infer<typeof analysisPlanningSchema>;
export type FileAnalysisPlan = z.infer<typeof fileAnalysisPlanSchema>;
