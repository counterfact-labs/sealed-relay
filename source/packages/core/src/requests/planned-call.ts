import type { CoreSettings } from "../settings";
import type { PlannedCallDescription } from "../contracts/planned-call-description";
import { selectAnswerFormat } from "../contracts/requests";
import { anthropicStructuredLimit } from "../llm/output-limit";
import { requestRoute } from "./routes";
import { PLANNED_INPUT_TOKENS } from "./planned-limits";
export { PLANNED_INPUT_BYTES, PLANNED_CALL_COUNT, PLANNED_INPUT_TOKENS, PLANNED_OUTPUT_TOKENS } from "./planned-limits";

export type PlannedSource = readonly { path: string; size: number }[];

export function plannedCall(settings: CoreSettings, templateId: string, answer: string, model: string, calls: number,
  maxInputBytes: number, output?: number): PlannedCallDescription {
  return { routeId: requestRoute(templateId), templateId, answerFormatId: selectAnswerFormat(templateId, answer, settings), model, calls,
    maxInputBytes, maxInputTokens: PLANNED_INPUT_TOKENS,
    maxOutputTokens: output ?? anthropicStructuredLimit({ model }) };
}
