import { z } from "zod";
import { modelName } from "./requests";
import { PLANNED_CALL_COUNT, PLANNED_INPUT_BYTES, PLANNED_INPUT_TOKENS, PLANNED_OUTPUT_TOKENS } from "../requests/planned-call";

const count = (max: number) => z.number().int().positive().safe().max(max);
// These are the existing paid-plan ceilings; selection and authorization keep their owners.
export const plannedCallDescriptionSchema = z.strictObject({
  routeId: modelName, templateId: modelName, answerFormatId: modelName, model: modelName,
  calls: count(PLANNED_CALL_COUNT), maxInputBytes: count(PLANNED_INPUT_BYTES),
  maxInputTokens: count(PLANNED_INPUT_TOKENS), maxOutputTokens: count(PLANNED_OUTPUT_TOKENS),
});
export type PlannedCallDescription = Readonly<z.infer<typeof plannedCallDescriptionSchema>>;
