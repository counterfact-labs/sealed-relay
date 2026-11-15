import type { z } from "zod";
import type { ExecutionRequest } from "@counterfact-labs/analysis-core/contracts/execution-request";
import { parseHeadlineValidationReport } from "@counterfact-labs/analysis-core/analysis/headlines/answer";
import { headlineValidationReportSchema, type HeadlineEvidence } from "@counterfact-labs/analysis-core/analysis/headlines/types";

/** Headline composition changes the relay answer shape while the provider schema stays fixed. */
export function modelAnswerSchema(request: Pick<ExecutionRequest, "template" | "inputs">, providerSchema: z.ZodType): z.ZodType {
  if (request.template !== "finding-headlines") return providerSchema;
  return headlineValidationReportSchema.refine(value =>
    parseHeadlineValidationReport(value, request.inputs.data.evidence as HeadlineEvidence[]) !== null);
}
