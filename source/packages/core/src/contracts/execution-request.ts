import { z } from "zod";
import type { ModelExecutor as RuntimeExecutor } from "../llm/execution";
import { requestAnalysisSettings } from "./relay-analysis";

const jsonValue: z.ZodType<unknown> = z.lazy(() => z.union([
  z.string(), z.number(), z.boolean(), z.null(), z.array(jsonValue), z.record(z.string(), jsonValue),
]));
export const executionInputs = z.object({
  data: z.record(z.string(), jsonValue), settings: requestAnalysisSettings,
  maxInputBytes: z.number().int().positive().optional(),
}).strict();
// These are wire bounds, not model eligibility or pricing policy. The server still authorizes each attempt.
export const modelName = z.string().min(1).max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/);
export const requestLimits = z.object({
  maxTokens: z.number().int().positive().optional(), effort: z.enum(["low", "medium", "high", "max"]).optional(),
  thinking: z.literal("disabled").optional(), promptCache: z.boolean().optional(),
}).strict();
export const executionRequest = z.object({
  template: z.string().min(1), inputs: executionInputs, answerFormat: z.string().min(1), model: modelName,
  limits: requestLimits.optional(),
}).strict();
export type ExecutionRequest = z.infer<typeof executionRequest>;
export type ModelExecutor = RuntimeExecutor<ExecutionRequest>;
