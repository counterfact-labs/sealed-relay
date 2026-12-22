import { findingsFormat } from "../analysis/fix-outcome-format";
import { mergedFindingWordingEnabled as wordingEnabled, type JobSettings } from "../settings";

const findingWriters = new Set([
  "derive-findings", "derive-findings-legacy", "derive-findings-no-outcome", "derive-findings-legacy-no-outcome",
  "derive-structure", "derive-shape", "parts-cross-check",
]);

export function templateUsesMergedFindingWording(template: string, settings: JobSettings): boolean {
  // The shared include has its own version; other callers must actually return findings.
  return wordingEnabled(settings) && (findingWriters.has(template) || template === "finding-wording");
}

/** Cross-part comparisons share a template across both option-outcome formats. */
export function findingWordingConditions(template: string, settings: JobSettings) {
  return { mergedFindingWording: templateUsesMergedFindingWording(template, settings),
    findingExpectedOutcome: !template.endsWith("-no-outcome") && (template !== "parts-cross-check" || findingsFormat(settings).switches.expectedOutcome) };
}
