import { z } from "zod";
import { ANALYSIS_SELECTION_LIMITS } from "./analysis-selection";
import { selectionPathSchema } from "./selection-paths";

const paths = z.array(selectionPathSchema).max(ANALYSIS_SELECTION_LIMITS.files);
export const analysisPlanningSchema = z.discriminatedUnion("kind", [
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
