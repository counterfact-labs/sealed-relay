import type { RequestPolicy } from "@counterfact-labs/analysis-core/contracts/requests";
import type { PlannedCallDescription } from "@counterfact-labs/analysis-core/contracts/planned-call-description";
import { stableStringify } from "@counterfact-labs/analysis-core/llm/stable-json";
import { id } from "../../contract/console";
import type { SealedBundle } from "../../contract/messages";

/** Authenticated bundle metadata owns which planned templates and formats are available. */
export function checkPlannedCallsAgainstBundle(bundle: Pick<SealedBundle, "templates" | "answerFormats" | "metadata">,
  calls: readonly Pick<PlannedCallDescription, "templateId" | "answerFormatId">[], policy?: RequestPolicy): void {
  for (const { templateId, answerFormatId } of calls) {
    id.parse(templateId);
    id.parse(answerFormatId);
    const template = Object.hasOwn(bundle.metadata.templates, templateId) ? bundle.metadata.templates[templateId] : undefined;
    if (!bundle.templates.includes(templateId) || !bundle.answerFormats.includes(answerFormatId)
      || !template?.answerFormats.includes(answerFormatId)) throw new Error("Unsupported planned template or format");
    if (policy !== undefined) {
      const rule = Object.hasOwn(policy, templateId) ? policy[templateId] : undefined;
      if (!rule || rule.role !== template.role || !rule.answerFormats.includes(answerFormatId)
        || stableStringify([...new Set(rule.answerFormats)].sort()) !== stableStringify([...new Set(template.answerFormats)].sort())) {
        throw new Error("Runtime and sealed policy differ");
      }
    }
  }
}
