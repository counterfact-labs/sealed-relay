import { notActiveEnabled } from "../analysis/finding-activity-switch";
import { createCheckText } from "./check-text";
import { createShapeText } from "./shape-text";
import { render } from "../llm/render";
import { selectAnalysisTemplate } from "../contracts/requests";
import { createCategoryText } from "./category-text";
import type { TemplateInputs } from "../llm/render";
import type { CheckInput } from "../analysis/check/types";
import type { Inventory } from "../analysis/split-check/types";
import { definitionPartsEnabled, nameGroundingEnabled, promptAgreementEnabled, type JobSettings } from "../settings";
import type { RequestTemplate } from "../llm/build-request";
import type { InstructionText } from "./instruction-text";

export function createStageInputs(text: InstructionText) {
  const { checkPromptBlocks } = createCheckText(text);
  const { shapeInputs } = createShapeText(text);
  const { templates } = text;
  const { categoryBlock, categoryRules } = createCategoryText(text);

  function stageInputs(template: string, inputs: Record<string, unknown>, settings: JobSettings, registrations: Readonly<Record<string, RequestTemplate>> = {}, answerFormat?: string): TemplateInputs {
    if (template.startsWith("derive-findings")) {
      const pass = inputs.pass as TemplateInputs | null | undefined;
      return { ...inputs, definitionParts: definitionPartsEnabled(settings),
        ...(pass ? { pass: { ...pass, slicedFiles: pass.slicedFiles ?? [] } } : {}) } as TemplateInputs;
    }
    if (template === "derive-shape") return { ...inputs, ...shapeInputs(inputs.inventoryData as Inventory) } as TemplateInputs;
    if (template.startsWith("check-findings") || template === "second-opinion") {
      const blocks = checkPromptBlocks(inputs.checkInput as CheckInput);
      const categories = categoryBlock(settings);
      const rules = categoryRules(settings, "check");
      const promptAgreement = promptAgreementEnabled(settings);
      const notActiveGroup = notActiveEnabled(settings);
      const nameGrounding = nameGroundingEnabled(settings) && (inputs.checkInput as CheckInput).skippedFiles !== undefined;
      const shared = { ...inputs, fixRuleReuse: answerFormat === "checkFixReuse", nameGrounding, notActiveGroup, promptAgreement, categories, categoryRules: rules, core: blocks[0].text, claims: blocks[1].text };
      if (template !== "second-opinion") return shared as TemplateInputs;
      let checkTemplate: string;
      try {
        if (typeof inputs.checkTemplate !== "string") throw new Error();
        checkTemplate = selectAnalysisTemplate("check", settings, inputs.checkTemplate);
      } catch { throw new Error("Unknown check template"); }
      const registered = typeof checkTemplate === "string" && Object.hasOwn(registrations, checkTemplate) ? registrations[checkTemplate] : undefined;
      if (registered?.route !== "finding_check" || registered.system === undefined) {
        throw new Error("Unknown check template");
      }
      return { ...shared, checkSystem: render(registered.system, { nameGrounding, fixRuleReuse: false, notActiveGroup, promptAgreement, categories, categoryRules: rules }, templates) } as TemplateInputs;
    }
    return inputs as TemplateInputs;
  }
  return { stageInputs };
}
