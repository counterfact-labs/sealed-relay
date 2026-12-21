import { createProviderBarrier } from "./capture-provider-barrier";
import { createCaptureDispatch } from "./capture-dispatch";
import { anthropicInputTokens, anthropicLlm } from "../adapters/anthropic.ts";
import { createConfidentialSpaceClient } from "./confidential-space.ts";
import { createRelayRuntime } from "./handle.ts";
import { checkLeak } from "./leak-check.ts";
import { ReservationError } from "./reservations.ts";
import { compiledBillingEndpoint } from "./production-config.ts";
import { createProductionReservations, type ProductionReservationDependencies } from "./production-reservations";
import type { ProductionRuntimeInput } from "./production-runtime-types.ts";

declare const __RELAY_MAX_TRACKED_PER_CLIENT__: number;
declare const __RELAY_GLOBAL_MAX_CONCURRENCY__: number;

export type ProductionCallDependencies = ProductionReservationDependencies & {
  captureDispatchEnabled?: boolean;
  dispatchEvidence?: ReturnType<typeof createConfidentialSpaceClient>["issueEvidence"];
};
export type ProductionCallInput = Omit<ProductionRuntimeInput, "engine" | "engineHost">;

/** Both fixed production compositions use the same paid-attempt and billing owners. */
export function createProductionCallRuntime(input: ProductionCallInput, dependencies: ProductionCallDependencies = {}) {
  if (dependencies.captureDispatchEnabled && !input.providerFetch) throw new ReservationError();
  if (input.billingEndpoint !== compiledBillingEndpoint()) throw new ReservationError();
  const launcher = dependencies.evidence ?? createConfidentialSpaceClient().issueEvidence;
  const reservations = createProductionReservations({ request: dependencies.request, evidence: launcher });
  const runtime = createRelayRuntime({ registry: input.registry, bundleVersion: input.registry.bundleMetadata?.version ?? "",
    reservations, checkLeak, clock: input.clock,
    ...(typeof __RELAY_MAX_TRACKED_PER_CLIENT__ === "undefined" ? {} : { maxTrackedPerClient: __RELAY_MAX_TRACKED_PER_CLIENT__ }),
    ...(typeof __RELAY_GLOBAL_MAX_CONCURRENCY__ === "undefined" ? {} : { maxConcurrency: __RELAY_GLOBAL_MAX_CONCURRENCY__ }),
    countInputTokens: (call, settings) => anthropicInputTokens(settings, input.modelClient, call),
    createModel: (onUsage, settings, onDispatch) => {
      const client = onDispatch ? input.modelClient.withOptions({ maxRetries: 0,
        fetch: createProviderBarrier(input.providerFetch!, onDispatch).fetch }) : input.modelClient;
      return anthropicLlm(settings, { client, onUsage });
    },
  });
  if (!dependencies.captureDispatchEnabled) return runtime;
  return { ...runtime, captureDispatch: createCaptureDispatch({ execute: runtime.execute,
    evidence: dependencies.dispatchEvidence ?? launcher, now: input.clock?.now }) };
}
