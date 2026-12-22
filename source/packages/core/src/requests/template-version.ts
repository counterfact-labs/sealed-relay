import { createHash } from "node:crypto";
import type { InstructionText } from "./instruction-text";
import { renderConditions } from "../llm/render";
import { fixRuleReuseEnabled, definitionPartsEnabled, nameGroundingEnabled, promptAgreementEnabled, type JobSettings } from "../settings";
import { notActiveEnabled } from "../analysis/finding-activity-switch";
import { toolBehaviorText } from "./category-text";
import { findingWordingConditions } from "./finding-wording";
export type PromptVersion = Readonly<{ name: string; hash: string }>;

export type PublicTemplateVersions = { includes: Readonly<Record<string, { expandedSize: number; expandedFingerprint: string }>> };

export function createTemplateVersion(source: InstructionText | PublicTemplateVersions) {
  function publicVersion(name: string) {
    if (!("includes" in source) || !Object.hasOwn(source.includes, name)) throw new Error(`Unknown template: ${name}`);
    return source.includes[name];
  }

  function templateBytes(name: string): number {
    return "templateText" in source ? Buffer.byteLength(renderConditions(source.templateText(name), findingWordingConditions(name, {}))) : publicVersion(name).expandedSize;
  }

  // Include shared wording, but only the branch this job saved, so the off switch preserves earlier versions.
  function promptVersion(name: string, settings: JobSettings = {}): PromptVersion {
    if (!("templateText" in source)) return { name, hash: publicVersion(name).expandedFingerprint };
    const template = renderConditions(source.templateText(name),
      { ...findingWordingConditions(name, settings), fixRuleReuse: fixRuleReuseEnabled(settings), definitionParts: definitionPartsEnabled(settings), nameGrounding: nameGroundingEnabled(settings), promptAgreement: promptAgreementEnabled(settings), notActiveGroup: notActiveEnabled(settings) });
    // Second opinions compose a checker system, which supplies the same category rules.
    const toolText = /{{(?:categoryRules|checkSystem)}}/.test(template) ? toolBehaviorText(source, settings) : "";
    return { name, hash: createHash("sha256").update(template).update(toolText).digest("hex") };
  }

  function assertPromptVersions(prompts: readonly PromptVersion[], settings: JobSettings = {}): void {
    for (const prompt of prompts) {
      if (promptVersion(prompt.name, settings).hash !== prompt.hash) throw new Error("Counterfact's instructions changed since this analysis started. Start a new analysis.");
    }
  }
  return { templateBytes, promptVersion, assertPromptVersions };
}
