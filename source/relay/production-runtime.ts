import type { ProductionRuntimeInput, AnalysisSessionPorts } from "./production-runtime-types.ts";
import { engineIdentity } from "../bundle/seal/engine.ts";
import { createConfinedSession } from "./engine-host.ts";
import { analysisFailure } from "../packages/core/src/contracts/relay-analysis";
import type { ConfinedSession } from "../packages/core/src/contracts/engine-process";
import { findingAudienceSettings } from "@counterfact-labs/analysis-core/analysis/finding-audience-switch";
import { createProductionCallRuntime, type ProductionCallDependencies } from "./production-call-runtime.ts";

/** Compose the paid-attempt owners; startup supplies an authenticated registry and a constrained client. */
export async function createProductionRuntime(input: ProductionRuntimeInput, dependencies: ProductionCallDependencies = {}) {
  const checkEngine = () => {
    try { engineIdentity.parse(input.engine.identity); input.engine.checkReady(); }
    catch { throw new Error("Sealed engine unavailable"); }
  };
  checkEngine();
  const runtime = createProductionCallRuntime(input, dependencies);
  const sessions = new Set<ConfinedSession>();
  const bindings = new Set<Promise<ConfinedSession>>();
  const shutdown = new AbortController();
  let closed = false;
  return { ...runtime,
    async checkPolicy() { checkEngine(); await runtime.checkPolicy(); },
    bindAnalysis(ports: AnalysisSessionPorts): Promise<ConfinedSession> {
      const binding = bind(ports);
      bindings.add(binding);
      void binding.finally(() => bindings.delete(binding)).catch(() => {});
      return binding;
    },
    async close() {
      closed = true;
      shutdown.abort();
      try {
        try { input.engine.close(); } finally {
          await Promise.allSettled([...bindings]);
          await Promise.allSettled([...sessions].map(session => session.close()));
        }
      } catch { /* A loader close failure must not prevent child cleanup. */ }
      finally { runtime.close(); }
    },
  };

  async function bind(ports: AnalysisSessionPorts): Promise<ConfinedSession> {
    if (closed || !input.engineHost) throw analysisFailure("unavailable");
    checkEngine();
    const lifetime = ports.costCurveLifetime;
    let costWorkflow = false;
    const binding: { session?: ConfinedSession; closed: boolean } = { closed: false };
    const signal = ports.progress.signal ? AbortSignal.any([ports.progress.signal, shutdown.signal]) : shutdown.signal;
    const child = await createConfinedSession({ ...input.engineHost, ports: { ...ports, progress: {
      signal, assertHeld: () => ports.progress.assertHeld(), elapsedMs: () => costWorkflow ? lifetime!.now() - lifetime!.startedAt : ports.progress.elapsedMs(),
      checkpoint: code => ports.progress.checkpoint(code),
    } }, runtime, bundleVersion: input.registry.bundleMetadata?.version ?? "",
      onClose() { binding.closed = true; if (binding.session) sessions.delete(binding.session); } });
    if (closed) { await child.close(); throw analysisFailure("unavailable"); }
    const session: ConfinedSession = Object.freeze({
      prepare: async (value: Parameters<ConfinedSession["prepare"]>[0]) => {
        costWorkflow = "costCurve" in value && value.costCurve !== undefined;
        if (costWorkflow && !lifetime) throw analysisFailure("unavailable");
        return child.prepare({ ...value, settings: findingAudienceSettings(value.settings, input.registry.bundleMetadata) });
      },
      run: child.run,
      cancel: child.cancel,
      close: child.close,
    });
    binding.session = session;
    if (!binding.closed) sessions.add(session);
    return session;
  }
}
