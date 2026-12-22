import type { HeadlineEvidence } from "../analysis/headlines/types";
import { MODELS } from "../llm/types";

/** Frozen request shape for historical bundle metadata; current registries do not admit this template. */
export function headlineRequest(evidence: readonly HeadlineEvidence[]) {
  return { template: "finding-headlines", answerFormat: "findingHeadlines" as const, model: MODELS.mechanical,
    limits: { maxTokens: 4096 }, inputs: { evidence } };
}
