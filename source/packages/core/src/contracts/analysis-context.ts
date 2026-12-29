import { z } from "zod";
import { analysisPlanningSchema, ciSetupAgentsSchema } from "./analysis-planning";
import { publicReportSchema, proposalRejectionReason } from "./public-report-schema";
import { findingAssessmentSchema } from "./finding-assessment";
import type { AgentProposal } from "./agent-proposal";
import { analysisFile } from "./relay-analysis";
import { selectionPathSchema } from "./selection-paths";
import { analysisSelectionFileTransportRequestSchema, analysisSelectionTransportResultSchema } from "./analysis-selection";
import type { AnalysisSize } from "../conventions/analysis-fit";
import type { CoreSettings } from "../settings";

// Saved reports and their contexts are each limited to 64 MiB by the local result reader.
export const PREVIOUS_ANALYSIS_BYTES = 128 * 1024 * 1024 + 1024;
export const PREVIOUS_ANALYSIS_PART_BYTES = 256 * 1024;
export const previousAnalysisSchema = z.strictObject({ report: publicReportSchema, assessments: z.array(findingAssessmentSchema) });
export type PreviousAnalysis = z.infer<typeof previousAnalysisSchema>;
const previousAnalysisTransport = z.strictObject({ parts: z.array(analysisFile.refine(file => file.size > 0
  && file.size <= PREVIOUS_ANALYSIS_PART_BYTES)).min(1).max(Math.ceil(PREVIOUS_ANALYSIS_BYTES / (PREVIOUS_ANALYSIS_PART_BYTES - 3))) })
  .refine(value => value.parts.reduce((total, part) => total + part.size, 0) <= PREVIOUS_ANALYSIS_BYTES
    && new Set(value.parts.map(part => part.id)).size === value.parts.length);

export function analysisContextSchemas<P extends z.ZodType<AgentProposal>>(owners: { proposal: P; analysisSize: z.ZodType<AnalysisSize>; settings?: CoreSettings }) {
  const preparationContext = z.strictObject({
    repoKey: z.string().min(1).max(4096).refine(value => !/[\\\0\r\n]/.test(value) && !value.startsWith("/") && !/^[a-zA-Z]:/.test(value)),
    selectedRoot: z.union([z.literal("."), selectionPathSchema]).nullable(), proposal: owners.proposal.optional(),
    proposalOrigin: z.literal("counterfact.yml").optional(),
    selection: analysisSelectionFileTransportRequestSchema.optional(),
    planning: analysisPlanningSchema.optional(),
    previousAnalysis: previousAnalysisTransport.optional(),
  }).refine(value => (!value.proposalOrigin || !!value.proposal) && (!value.selection || value.selectedRoot === null) && !(value.selection && value.planning) && !(value.planning && value.previousAnalysis));
  const finalFile = z.strictObject({ source: analysisFile, resultPath: selectionPathSchema });
  const finalFiles = z.array(finalFile).refine(values => new Set(values.map(file => file.source.id)).size === values.length
    && new Set(values.map(file => file.resultPath)).size === values.length);
  // The child supplies the existing membership owner's answer, including its proven scope choices.
  const membership = analysisSelectionTransportResultSchema.optional();
  const proposalOmissions = z.array(z.strictObject({ path: z.string().min(1).max(512), reason: proposalRejectionReason,
    proposalIndex: z.number().int().min(0).max(199) })).max(200).optional();
  return { preparationContext, finalFile, finalFiles, analysisSize: owners.analysisSize, membership, proposalOmissions,
    ciSetupAgents: ciSetupAgentsSchema(owners.proposal, owners.settings) };
}
export type PreparationContext = z.infer<ReturnType<typeof analysisContextSchemas>["preparationContext"]>;
export type FinalAnalysisFile = z.infer<ReturnType<typeof analysisContextSchemas>["finalFile"]>;
