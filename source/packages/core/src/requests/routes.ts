import type { RequestTemplate } from "../llm/build-request";

const routes: Readonly<Record<string, string>> = Object.freeze({
  "cost-curve": "cost_curve",
  "benchmark-judge": "score_match",
  "benchmark-fix-rule-reuse": "fix_rule_reuse_judge",
  "judge-code-prompt": "judge-code-prompt",
  "derive-findings": "derive_findings",
  "derive-findings-legacy": "derive_findings",
  "derive-findings-no-outcome": "derive_findings",
  "derive-findings-legacy-no-outcome": "derive_findings",
  "parts-cross-check": "parts_cross_check",
  "derive-structure": "derive_structure",
  "structure-recheck": "structure_recheck",
  "derive-shape": "derive_shape",
  "scope-items": "scope_check_structure",
  "scope-findings": "scope_check",
  "explain-sources": "explain_sources",
  "finding-headlines": "finding_headlines",
  "check-fix": "check_fix",
  "check-findings": "finding_check",
  "check-findings-precision-v1": "finding_check",
  "second-opinion": "finding_second_opinion"
});

export function requestRoute(template: string): string {
  if (!Object.hasOwn(routes, template)) throw new Error("Unknown analysis template");
  return routes[template];
}

export function routeRegistrations(templates: Record<string, RequestTemplate>): Record<string, RequestTemplate> {
  return Object.fromEntries(Object.entries(templates).map(([name, template]) => [name, { ...template, route: requestRoute(name) }]));
}
