import { routeRegistrations } from "./routes";
import { z } from "zod";
import { answerFormats } from "./answer-formats";
import { createSchemaDescriptions } from "./schema-descriptions";
import { createStageInputs } from "./stage-inputs";
import { createRequestInputs } from "./request-inputs";
import { buildRequest, type ModelRequest, type RequestTemplate, type RequestRegistry } from "../llm/build-request";
import { applyCacheBreakpoints, promptCachePolicy } from "../llm/cache-policy";
import type { JobSettings } from "../settings";
import { analysisExecutionRequest, executionRequest, isFindingVerdictFormat, requestPolicy, selectAnswerFormat } from "../contracts/requests";

import type { ModelRequest as ExecutionRequest } from "../llm/execution";

import { createInstructionText, type InstructionText } from "./instruction-text";

export const CHECK_FIX_LIMITS = Object.freeze({ maxInputBytes: 80000, maxInputTokens: 24000, maxOutputTokens: 1536 });

export class InputBudgetError extends Error {
  override name = "InputBudgetError";
}

export function createRequestRegistry(text: InstructionText) {
  const { templates, descriptions } = text;
  const { withDescriptions } = createSchemaDescriptions(text);
  const formats = answerFormats(withDescriptions, text.description);

  // Registrations supply wording and project the shared policy's cache boundaries.
  function registrations(): Record<string, RequestTemplate> {
    const check: RequestTemplate = { prompt: templates["check-evidence"],
      promptBlocks: [{ text: "{{core}}" }, { text: "{{claims}}" }] };
    const registered = routeRegistrations({
      "cost-curve": { prompt: templates["cost-curve"] },
      "benchmark-judge": { system: templates["benchmark-judge"], prompt: "{{data}}" },
      "benchmark-fix-rule-reuse": { system: templates["benchmark-fix-rule-reuse"], prompt: "{{data}}" },
      "judge-code-prompt": { prompt: templates["judge-code-prompt"] },
      "derive-findings": { prompt: templates["derive-findings"] },
      "derive-findings-legacy": { prompt: templates["derive-findings-legacy"] },
      "derive-findings-no-outcome": { prompt: templates["derive-findings-no-outcome"] },
      "derive-findings-legacy-no-outcome": { prompt: templates["derive-findings-legacy-no-outcome"] },
      "parts-cross-check": { prompt: templates["parts-cross-check"] },
      "derive-structure": { prompt: templates["derive-structure"] },
      "structure-recheck": { system: templates["structure-recheck-system"], prompt: templates["structure-recheck"] },
      "derive-shape": { prompt: templates["derive-shape"] },
      "scope-items": { prompt: templates["scope-items"], system: templates["scope-system"] },
      "scope-findings": { prompt: templates["scope-findings"], system: "{{system}}" },
      "check-findings": { ...check, system: templates["check-findings"] },
      "check-findings-precision-v1": { ...check, system: templates["check-findings-precision-v1"] },
      "second-opinion": { ...check, system: templates["opinion-system"] },
      "explain-sources": { prompt: templates["source-evidence"], system: templates["explain-sources"] },
      "finding-headlines": { system: templates["finding-headlines"], prompt: "{{data}}" },
      "check-fix": { prompt: templates["check-fix"], renderedByteBudget: CHECK_FIX_LIMITS.maxInputBytes },
    });
    return Object.fromEntries(Object.entries(registered).map(([template, registration]) => [template, {
      ...registration, ...(registration.promptBlocks ? {
        promptBlocks: applyCacheBreakpoints(registration.promptBlocks, promptCachePolicy({}, { template }).breakpoints),
      } : {}),
    }]));
  }

  type Format = keyof typeof formats;
  function instructionRegistry() {
    return { templates: registrations(), includes: templates, answerFormats: formats, descriptions, policy: requestPolicy() };
  }

  function analysisModelRequest<F extends Format>(request: Omit<ModelRequest<F>, "inputs"> & { inputs: Record<string, unknown> }, settings: JobSettings = {}) {
    const answerFormat = Object.hasOwn(requestPolicy(), request.template)
      ? selectAnswerFormat(request.template, request.answerFormat, settings) : request.answerFormat;
    return prepareAnalysisRequest({ ...request, answerFormat }, instructionRegistry(), settings);
  }

  function analysisRequest<F extends Format>(request: Omit<ModelRequest<F>, "inputs"> & { inputs: Record<string, unknown> }, settings: JobSettings = {}) {
    const call = buildAnalysisCall(analysisExecutionRequest(request, settings), instructionRegistry());
    return { ...call, schema: call.schema as (typeof formats)[F] };
  }

  return { instructionRegistry, analysisModelRequest, analysisRequest, buildAnalysisCall: (request: ExecutionRequest) => buildAnalysisCall(request, instructionRegistry()), withDescriptions, callInputBytes };
}

export function callInputBytes(call: { prompt: string; system?: string }) {
  return Buffer.byteLength(call.prompt) + Buffer.byteLength(call.system ?? "");
}

// Source and sealed execution inject the same plain registry; neither path assembles wording elsewhere.
function prepareAnalysisRequest(request: Omit<ModelRequest, "inputs"> & { inputs: Record<string, unknown> }, registry: RequestRegistry, settings: JobSettings) {
  const policy = registry.policy ?? requestPolicy();
  if (!Object.hasOwn(policy, request.template) || !policy[request.template].answerFormats.includes(request.answerFormat)) {
    throw new Error("Unsupported template answer format");
  }
  if (!Object.hasOwn(requestPolicy(), request.template)) return { ...request, inputs: request.inputs as import("../llm/render").TemplateInputs };
  const text = createInstructionText({ templates: registry.includes ?? {}, descriptions: registry.descriptions ?? {} });
  const { stageInputs } = createStageInputs(text);
  const { enrichRequestInputs } = createRequestInputs(text);
  const activity = request.answerFormat.endsWith("-activity")
    || (isFindingVerdictFormat(request.answerFormat) && request.inputs.findingActivityEnabled === true);
  const selectedSettings = { ...settings, CF_NOT_ACTIVE_GROUP: activity ? "1" : "0" };
  return { ...request,
    inputs: enrichRequestInputs(request.template, stageInputs(request.template, request.inputs, selectedSettings, registry.templates, request.answerFormat), selectedSettings) };
}

export function buildAnalysisCall(request: ExecutionRequest, registry: RequestRegistry) {
  const parsed = executionRequest.parse({ template: request.template, inputs: request.inputs,
    answerFormat: request.answerFormat, model: request.model, ...(request.limits ? { limits: request.limits } : {}) });
  const { data, settings, maxInputBytes } = parsed.inputs;
  const selectedSettings = { ...settings, CF_FINDING_TOOL_RECALL: data.findingToolRecallEnabled === true ? "1" : "0",
    CF_DEFINITION_PARTS: data.definitionPartsEnabled === true ? "1" : "0", CF_FINDING_NAME_GROUNDING: data.nameGroundingEnabled === true ? "1" : "0" };
  // The execution envelope already chose its format before relay authorization.
  const call = buildRequest(prepareAnalysisRequest({ ...parsed, inputs: data as Record<string, unknown> }, registry, selectedSettings), registry);
  if (maxInputBytes !== undefined && callInputBytes(call) > maxInputBytes) {
    throw new InputBudgetError("serialized evidence exceeds the priced input budget");
  }
  const context = parsed.template === "judge-code-prompt" ? z.object({ path: z.string(), line: z.number() }).parse(data.at)
    : parsed.template === "structure-recheck" ? z.object({ childId: z.string() }).parse(data) : {};
  const prepared = { ...call, ...(Object.hasOwn(requestPolicy(), parsed.template) && parsed.template !== "benchmark-judge" ? { context } : {}) };
  // Bounded registrations reserve a complete request, including escaping and the answer schema.
  // Keep the legacy prompt/system accounting unchanged for every other template.
  const renderedByteBudget = registry.templates[parsed.template].renderedByteBudget;
  if (renderedByteBudget !== undefined && Buffer.byteLength(JSON.stringify({ ...prepared, schema: z.toJSONSchema(call.schema) }), "utf8")
    > Math.min(maxInputBytes ?? renderedByteBudget, renderedByteBudget)) {
    throw new InputBudgetError("serialized evidence exceeds the priced input budget");
  }
  return prepared;
}
