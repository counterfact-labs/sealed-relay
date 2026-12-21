import { validateProductionEngine, withProductionStartupConfig } from "./production-config.ts";
import { productionRelease } from "./production-release.ts";
import { createProductionRuntime } from "./production-runtime.ts";
import type { Runtime, ProductionRuntimeInput } from "./production-runtime-types.ts";
import { loadProductionEngine } from "./production-engine.ts";
import { createStartup, type ProductionConfig, type StartupDependencies } from "./production-startup.ts";
import { createProductionEngineHost } from "./production-engine-host";
import { createProductionAnalysis } from "./production-analysis";
import type { EngineReadyNative } from "./engine-native-readiness";

// Reviewed production-release.ts supplies public pins, never environment settings.
export const productionConfig = Object.freeze({ ...withProductionStartupConfig(productionRelease) });
export type ProductionDependencies = StartupDependencies & {
  createRuntime?(input: ProductionRuntimeInput): Promise<Runtime>;
  loadEngine?: typeof loadProductionEngine;
  engineNative?: EngineReadyNative;
};

/** The final production composition always requires a pinned engine, including historical inputs. */
export function createProductionStartup(inputConfig: ProductionConfig, dependencies: ProductionDependencies) {
  return createStartup(inputConfig, dependencies, {
    validate(config) { validateProductionEngine(config.engine); },
    async load(config, ports) {
      return (dependencies.loadEngine ?? loadProductionEngine)(JSON.parse(await ports.read(config.enginePath)), {
        ...validateProductionEngine(config.engine), verificationKey: ports.verificationKey,
        keyService: { wrapKey: async () => { throw new Error(); }, unwrapKey: ports.unwrapKey },
      });
    },
    async createRuntime(input, engine, lifecycle) {
      if (dependencies.createRuntime) return dependencies.createRuntime({ ...input, engine });
      const host = await createProductionEngineHost({ engine, registry: input.registry,
        pin: validateProductionEngine(inputConfig.engine), onUnhealthy: lifecycle.markUnhealthy,
        ...(inputConfig.stagingNativeAcceptance ? { stagingNativeAcceptance: true, stagingNativePolicySha256: inputConfig.stagingNativePolicySha256 } : {}) }, dependencies.engineNative, dependencies.readFile);
      let runtime: Awaited<ReturnType<typeof createProductionRuntime>> | undefined;
      try {
        runtime = await createProductionRuntime({ ...input, engine, engineHost: host.options });
        const analysis = createProductionAnalysis({ registry: input.registry, pin: validateProductionEngine(inputConfig.engine),
          relayVersion: inputConfig.relayVersion, runtime, checkReady: host.checkReady });
        return { ...runtime, analysis, ...(host.stagingAcceptance ? { stagingAcceptance: host.stagingAcceptance } : {}),
          async checkPolicy() { host.checkReady(); await runtime!.checkPolicy(); host.checkReady(); },
          async close() { try { await runtime!.close(); } finally { await host.close(); } },
        };
      } catch { try { await runtime?.close(); } finally { await host.close(); } throw new Error("Confined analysis unavailable"); }
    },
  });
}
