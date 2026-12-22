export type { ModelRequest, RequestLimits, RequestRegistry, RequestTemplate, AnswerFormats } from "../llm/build-request";
export type { ExecutionOptions, RequestBuilder } from "../llm/execution";
export type { InstructionData, InstructionText } from "../requests/instruction-text";
export type { TemplateInputs, TemplateValue } from "../llm/render";

import type { CheckInput } from "../analysis/check/types";
import type { InstructionData } from "../requests/instruction-text";
import { mergedFindingWordingEnabled, definitionPartsEnabled, nameGroundingEnabled, toolBehaviorEnabled, fixRuleReuseEnabled, sourceNotesValidEnabled, type CoreSettings } from "../settings";
import { notActiveEnabled } from "../analysis/finding-activity-switch";
import { findingsFormat, findingsFormatVariants } from "../analysis/fix-outcome-format";
import { sourceNotesWireSchema, sourceNotesLegacyWireSchema } from "../requests/answer-schemas";
import { promptCachePolicy } from "../llm/cache-policy";
import type { ModelRequest as RuntimeRequest } from "../llm/execution";

import { filterAnalysisSettings } from "./relay-analysis";
export { ANALYSIS_SETTING_NAMES, filterAnalysisSettings } from "./relay-analysis";
import { executionRequest, type ExecutionRequest } from "./execution-request";
export { executionInputs, modelName, requestLimits, executionRequest } from "./execution-request";
export type { ExecutionRequest, ModelExecutor } from "./execution-request";

export type InstructionLoader = () => Promise<InstructionData>;

export function analysisExecutionRequest(request: RuntimeRequest, settings: CoreSettings = {}, maxInputBytes?: number): ExecutionRequest {
  // Check formats stay compatible; carry the saved wording choice as plain stage data.
  const data = { ...request.inputs };
  delete data.mergedFindingWordingEnabled;
  if (!mergedFindingWordingEnabled(settings)) data.mergedFindingWordingEnabled = false;
  const answerFormat = Object.hasOwn(policy, request.template) ? selectAnswerFormat(request.template, request.answerFormat, settings) : request.answerFormat;
  if (notActiveEnabled(settings) && isFindingVerdictFormat(request.answerFormat)) data.findingActivityEnabled = true;
  // New wording choices use stage data so the deployed settings vocabulary stays valid.
  delete data.findingToolRecallEnabled;
  if (toolBehaviorEnabled(settings)) data.findingToolRecallEnabled = true;
  delete data.definitionPartsEnabled;
  delete data.nameGroundingEnabled;
  if (request.template.startsWith("derive-findings") && request.inputs.pass && definitionPartsEnabled(settings)) data.definitionPartsEnabled = true;
  if ((request.template.startsWith("check-findings") || request.template === "second-opinion")
    && (request.inputs.checkInput as CheckInput | undefined)?.skippedFiles !== undefined && nameGroundingEnabled(settings)) data.nameGroundingEnabled = true;
  const inputs = { data, settings: filterAnalysisSettings(settings), ...(maxInputBytes === undefined ? {} : { maxInputBytes }) };
  // Optional undefined fields disappear on both execution paths, just as they do on the wire.
  return executionRequest.parse({ ...request, answerFormat,
    limits: { ...request.limits, promptCache: promptCachePolicy(settings, { template: request.template }, request.model).enabled },
    inputs: JSON.parse(JSON.stringify(inputs)) });
}

export type RequestPolicy = Readonly<Record<string, Readonly<{ role: "required" | "optional"; answerFormats: readonly string[]; answerValidation?: "stage" }>>>;
const rule = (role: "required" | "optional", ...answerFormats: string[]) => Object.freeze({ role, answerFormats: Object.freeze(answerFormats) });
const findings = findingsFormatVariants().map(variant => variant.name);
const policy: RequestPolicy = Object.freeze({
  "cost-curve": rule("required", "costCurve"),
  "derive-findings": rule("required", ...findings), "derive-findings-legacy": rule("required", ...findings),
  "derive-findings-no-outcome": rule("required", ...findings), "derive-findings-legacy-no-outcome": rule("required", ...findings),
  "parts-cross-check": rule("required", ...findings),
  "benchmark-judge": rule("required", "judge"), "judge-code-prompt": rule("optional", "codeJudge"),
  "benchmark-fix-rule-reuse": rule("required", "fixRuleReuseJudge"),
  "derive-structure": rule("optional", "structures", "structures-no-wording"), "structure-recheck": rule("optional", "recheck"),
  "derive-shape": rule("optional", "shape", "shape-no-wording"), "scope-items": rule("optional", "structureScope"),
  "scope-findings": rule("optional", "scope"), "check-findings": rule("optional", "check", "checkFixReuse"),
  "check-findings-precision-v1": rule("optional", "check", "checkFixReuse"),
  "second-opinion": rule("optional", "opinion"), "explain-sources": rule("optional", "sourceNotes", "sourceNotesValid"),
  "check-fix": rule("optional", "checkFix"),
});
export function requestPolicy(): RequestPolicy { return policy; }

export function selectAnalysisTemplate(kind: "derive" | "check", settings: CoreSettings, configured?: string): string {
  const base = configured ?? (kind === "derive" ? "derive-findings" : "check-findings");
  const valid = Object.keys(policy).filter(template => policy[template].answerFormats.includes(kind === "derive" ? "findings" : "check")
    && (kind !== "derive" || template.startsWith("derive-findings")));
  if (!valid.includes(base)) throw new Error("Unknown analysis template");
  return kind === "derive" && !findingsFormat(settings).switches.expectedOutcome && !base.endsWith("-no-outcome") ? `${base}-no-outcome` : base;
}

export function findingCheckFormat(settings: CoreSettings): "check" | "checkFixReuse" {
  return fixRuleReuseEnabled(settings) ? "checkFixReuse" : "check";
}

export function isFindingVerdictFormat(format: string): boolean {
  return format === "check" || format === "checkFixReuse" || format === "opinion";
}

export function sourceNotesFormat(settings: CoreSettings) {
  return sourceNotesValidEnabled(settings)
    ? { name: "sourceNotesValid" as const, schema: sourceNotesWireSchema }
    : { name: "sourceNotes" as const, schema: sourceNotesLegacyWireSchema };
}

/** A locally rejected success needs a fresh paid relay attempt, with the same recording identity. */
export function allowsLocalAnswerRetry(request: Pick<RuntimeRequest, "template" | "answerFormat">, retry = 1): boolean {
  return request.template === "explain-sources" && request.answerFormat === "sourceNotesValid" && retry === 1;
}

export function selectAnswerFormat(template: string, format: string, settings: CoreSettings): string {
  const selected = format === "findings" ? findingsFormat(settings).name : format === "check" ? findingCheckFormat(settings)
    : format === "sourceNotes" ? sourceNotesFormat(settings).name
    : (format === "structures" || format === "shape") && !mergedFindingWordingEnabled(settings) ? `${format}-no-wording` : format;
  if (!Object.hasOwn(policy, template) || !policy[template].answerFormats.includes(selected)) throw new Error("Unsupported template answer format");
  return selected;
}

export function recoverRequestFailure(template: string, error: unknown, rethrow: (error: unknown) => void): void {
  rethrow(error);
  if (!Object.hasOwn(policy, template) || policy[template].role !== "optional") throw error;
}
