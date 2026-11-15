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
    calls: calls.map(({ routeId, model, calls, maxInputBytes, maxInputTokens, maxOutputTokens }) =>
      ({ routeId, model, calls, maxInputBytes, maxInputTokens, maxOutputTokens })) });
}
