import { bundleContentHash } from "../bundle/seal/signature";
import { checkPlannedCallsAgainstBundle } from "../bundle/seal/planned-calls";
import type { PlannedCallDescription } from "@counterfact-labs/analysis-core/contracts/planned-call-description";
import { relayPlanSchema, type RelayPlan } from "../contract/console";
import type { SealedBundle } from "../contract/messages";

type PlanInput = {
  bundle: SealedBundle; relayVersion: string; calls: readonly PlannedCallDescription[];
};

/** Callers authenticate the bundle; validate its richer descriptions before exposing aggregate fields. */
export function prepareRelayPlanFromCalls({ bundle, relayVersion, calls }: PlanInput): RelayPlan {
  checkPlannedCallsAgainstBundle(bundle, calls);
  return relayPlanSchema.parse({ bundleVersion: bundle.version,
    bundleHash: bundleContentHash(bundle.sealed), relayVersion,
    ...(supportsRunBudget(relayVersion) ? { runBudgetProtocol: 1 } : {}),
    calls: calls.map(({ routeId, model, calls, maxInputBytes, maxInputTokens, maxOutputTokens }) =>
      ({ routeId, model, calls, maxInputBytes, maxInputTokens, maxOutputTokens })) });
}

function supportsRunBudget(relayVersion: string): boolean {
  // A suffixed build (rc, capture, dev) carries its base version's engine; names without a version are current builds.
  const version = /^relay-(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(relayVersion);
  if (!version) return true;
  const [major, minor, patch] = version.slice(1).map(Number);
  return major > 1 || major === 1 && (minor > 1 || minor === 1 && patch >= 4);
}
