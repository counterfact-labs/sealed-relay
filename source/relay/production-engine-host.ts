import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { isDeepStrictEqual } from "node:util";
import { engineHash, validateEngineProgram } from "../bundle/seal/engine";
import { stableStringify } from "../packages/core/src/llm/stable-json";
import { engineResourceSchemas } from "../packages/core/src/contracts/engine-resources";
import { engineIdentity, matchAnalysisRelease, type EnginePin } from "../contract/engine";
import type { InstructionRegistry } from "../bundle/seal/serialise";
import { ENGINE_CHANNEL_ADDON_PATH } from "./engine-control";
import { runStagingNativeAcceptance } from "./staging-native-acceptance";
import type { StagingNativeAcceptance } from "./staging-native-report";
import { nativeAssetInventory } from "./production-config";
import { createEngineSpawner } from "./engine-spawner";
import { processOwners, processChunks, engineInstructions, engineAnswerFormats } from "./engine-process-profile";
import type { EngineReadyNative } from "./engine-native-readiness";
import type { ProductionEngine } from "./production-engine";
import type { EngineHostOptions } from "./engine-host";

/** This owner alone turns authenticated engine/registry data into a production host. */
export async function createProductionEngineHost(input: { engine: ProductionEngine; registry: InstructionRegistry; pin: EnginePin; onUnhealthy(): void; stagingNativeAcceptance?: true; stagingNativePolicySha256?: string }, native?: EngineReadyNative, readPolicy: (path: string) => Promise<string> = path => readFile(path, "utf8")) {
  let spawner: ReturnType<typeof createEngineSpawner> | undefined;
  let streams: EngineHostOptions["initialization"]["streams"] | undefined;
  let stagingAcceptance: StagingNativeAcceptance | undefined;
  let accepting = false, unhealthy = false, closing: Promise<void> | undefined;
  function lost() {
    if (unhealthy) return;
    unhealthy = true; accepting = false;
    try { input.onUnhealthy(); }
    finally {
      // Leave the native callback before closing its shared control channel.
      queueMicrotask(() => { void close().catch(() => {}); });
    }
  }
  function checkReady() { if (!accepting) throw new Error("Confined analysis unavailable"); input.engine.checkReady(); }
  const close = () => closing ??= (async () => {
    accepting = false;
    try { await spawner?.close(); }
    finally { for (const bytes of Object.values(streams ?? {})) bytes.fill(0); }
  })();
  try {
    input.engine.checkReady();
    const program = validateEngineProgram(input.engine.initialization(input.pin));
    if (!isDeepStrictEqual(program.identity, engineIdentity.strip().parse(input.pin)) ||
      !isDeepStrictEqual(program.identity, input.engine.identity)) throw new Error();
    const bundle = input.registry.bundleMetadata;
    if (!bundle) throw new Error();
    matchAnalysisRelease(bundle.metadata?.analysis, input.pin, bundle.version);
    streams = { program: Buffer.from(program.program), instructions: Buffer.from(JSON.stringify(engineInstructions.parse({
      templates: input.registry.includes ?? {}, descriptions: input.registry.descriptions }))),
    answerFormats: Buffer.from(JSON.stringify(engineAnswerFormats.parse(Object.keys(input.registry.answerFormats)))) };
    for (const key of ["program", "instructions", "answerFormats"] as const) {
      if (streams[key].byteLength > processOwners.initialization[key].totalBytes) throw new Error();
    }
    native ??= createRequire(import.meta.url)(ENGINE_CHANNEL_ADDON_PATH) as EngineReadyNative;
    spawner = createEngineSpawner({ native, onUnhealthy: lost });
    const observed = await spawner.readiness();
    const schemas = engineResourceSchemas(input.pin.spawnerContract);
    const policy = schemas.policy.parse(observed.policy), ready = schemas.readiness.parse(observed.readiness);
    const stagedBytes = await readPolicy(nativeAssetInventory["engine-resources.json"].path);
    const staged = schemas.policy.parse(JSON.parse(stagedBytes));
    if (!isDeepStrictEqual(policy, staged) || ready.policySha256 !== engineHash(stagedBytes)) throw new Error();
    if (policy.swapMaxBytes !== 0 || ready.slots !== policy.slots || ready.policySha256 !== engineHash(stableStringify(policy))) throw new Error();
    if (input.stagingNativeAcceptance) {
      if (input.stagingNativePolicySha256 !== ready.policySha256) throw new Error();
      stagingAcceptance = await runStagingNativeAcceptance({ spawner, policy, policySha256: ready.policySha256 });
    } else if (input.stagingNativePolicySha256 !== undefined) throw new Error();
    if (unhealthy) throw new Error();
    accepting = true;
    const options: EngineHostOptions = { spawner, owners: processOwners, chunks: processChunks,
      initialization: { identity: program.identity, imports: program.imports, streams }, timeoutMs: 5 * 60_000 };
    return { options, checkReady, close, ...(stagingAcceptance ? { stagingAcceptance } : {}) };
  } catch { await close().catch(() => {}); throw new Error("Confined analysis unavailable"); }
}
