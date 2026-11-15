import vm from "node:vm";
import * as crypto from "node:crypto";
import * as path from "node:path";
import { ENGINE_EXPORTS, ENGINE_IMPORTS, validateEngineProgram, type EngineProgram, type EngineIdentity } from "../bundle/seal/engine.ts";
import type * as Entry from "../packages/core/src/stages/engine-session.ts";
import { analysisFailureCode } from "@counterfact-labs/analysis-core/contracts/relay-analysis";

type EntryPoints = Pick<typeof Entry, "prepareRelayAnalysis" | "runEngineAnalysis" | "createEngineSession">;
export type LoadedChildModule = EntryPoints & {
  readonly identity: Readonly<EngineIdentity>;
  checkReady(): void;
  close(): void;
};
export type LinkedChildModule = Readonly<{ evaluate(): Promise<LoadedChildModule> }>;
const builtins = { "node:crypto": crypto, "node:path": path };

function engineFailure(cause: unknown, cancelled: () => boolean = () => false): Error {
  const failure = new Error("Sealed engine unavailable");
  try {
    if (cancelled()) return Object.assign(failure, { code: analysisFailureCode.parse("cancelled") });
    if (cause === null || typeof cause !== "object" && typeof cause !== "function") return failure;
    // VM errors have a different prototype; inspect only an explicit data field, never getters or private messages.
    const descriptor = Object.getOwnPropertyDescriptor(cause, "code");
    if (!descriptor || !("value" in descriptor)) return failure;
    const code = analysisFailureCode.safeParse(descriptor.value);
    return code.success ? Object.assign(failure, { code: code.data }) : failure;
  } catch { return failure; }
}

/** Link authenticated program data in memory. The caller owns memfd sealing and Linux confinement, including final hardening before evaluate(). */
export async function linkChildModule(value: EngineProgram): Promise<LinkedChildModule> {
  try {
    if (typeof vm.SourceTextModule !== "function") throw new Error();
    const opened = validateEngineProgram(value);
    if (/\/\/[#@]\s*source(?:Mapping)?URL\s*=/.test(opened.program)) throw new Error();
    const context = vm.createContext({ Buffer, TextEncoder, TextDecoder, AbortController, AbortSignal,
      URL, URLSearchParams, setTimeout, clearTimeout, queueMicrotask, structuredClone, console: undefined,
      performance: Object.freeze({ now: Object.freeze(() => performance.now()) }) },
    { codeGeneration: { strings: false, wasm: false } });
    const module = new vm.SourceTextModule(opened.program, { context, identifier: "counterfact:sealed-engine",
      importModuleDynamically: async () => { throw new Error("Sealed engine unavailable"); } });
    const imports = [...new Set(module.dependencySpecifiers)].sort();
    if (imports.length !== opened.imports.length || imports.some((name, i) => name !== opened.imports[i])) throw new Error();
    const linked = new Map<string, vm.Module>();
    await module.link(specifier => {
      if (!(ENGINE_IMPORTS as readonly string[]).includes(specifier)) throw new Error();
      let dependency = linked.get(specifier);
      if (!dependency) {
        const exports = builtins[specifier as keyof typeof builtins];
        dependency = new vm.SyntheticModule(Object.keys(exports), function () {
          for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
        }, { context, identifier: specifier });
        linked.set(specifier, dependency);
      }
      return dependency;
    });
    let evaluated = false;
    return Object.freeze({ async evaluate(): Promise<LoadedChildModule> {
      try {
        if (evaluated) throw new Error();
        evaluated = true;
        await module.evaluate();
        let entry: EntryPoints | undefined = module.namespace as EntryPoints;
        const names = Object.keys(entry).sort();
        if (names.length !== ENGINE_EXPORTS.length || names.some((name, i) => name !== ENGINE_EXPORTS[i]) ||
          ENGINE_EXPORTS.some(name => typeof Reflect.get(entry!, name) !== "function")) throw new Error();
        const current = () => { if (!entry) throw new Error("Sealed engine unavailable"); return entry; };
        return Object.freeze({ identity: Object.freeze(opened.identity),
          checkReady() { current(); },
          close() { entry = undefined; },
          createEngineSession(input: Parameters<EntryPoints["createEngineSession"]>[0]): ReturnType<EntryPoints["createEngineSession"]> {
            try {
              let session: ReturnType<EntryPoints["createEngineSession"]> | undefined = current().createEngineSession(input);
              const live = () => { current(); if (!session) throw new Error(); return session; };
              const call = async <T>(operation: () => Promise<T>): Promise<T> => {
                try { return await operation(); } catch (error) { throw engineFailure(error); }
              };
              return Object.freeze({
                prepare: (value: Parameters<ReturnType<EntryPoints["createEngineSession"]>["prepare"]>[0]) => call(() => live().prepare(value)),
                run: (value: { findingsOnly: boolean }) => call(() => live().run(value)),
                cancel: () => call(() => live().cancel()),
                async close() { try { await call(() => live().close()); } finally { session = undefined; } },
              });
            } catch (error) { throw engineFailure(error); }
          },
          prepareRelayAnalysis: (async (...args: Parameters<EntryPoints["prepareRelayAnalysis"]>) => {
            try { return await current().prepareRelayAnalysis(...args); } catch (error) {
              throw engineFailure(error, () => args[2]?.signal?.aborted === true);
            }
          }) as EntryPoints["prepareRelayAnalysis"],
          runEngineAnalysis: (async (...args: Parameters<EntryPoints["runEngineAnalysis"]>) => {
            try { return await current().runEngineAnalysis(...args); } catch (error) {
              throw engineFailure(error, () => args[1]?.progress?.signal?.aborted === true);
            }
          }) as EntryPoints["runEngineAnalysis"],
        });
      } catch { throw new Error("Unable to load sealed engine"); }
    } });
  } catch { throw new Error("Unable to load sealed engine"); }
}
