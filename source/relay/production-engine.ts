import { openEngine } from "../bundle/seal/open-engine";
import type { EngineProgram } from "../bundle/seal/engine";
import { enginePin, samePin, type EnginePin } from "../contract/engine";

export type ProductionEngine = Awaited<ReturnType<typeof loadProductionEngine>>;

/** Startup authenticates engine data; execution belongs to a confined session, never the loader. */
export async function loadProductionEngine(value: unknown, options: Parameters<typeof openEngine>[1]) {
  let opened: EngineProgram | undefined = await openEngine(value, options);
  const pin = enginePin.strip().parse(options);
  Object.freeze(opened.imports); Object.freeze(opened);
  const identity = opened.identity;
  const current = () => {
    if (!opened) throw new Error("Sealed engine unavailable");
    return opened;
  };
  return Object.freeze({ identity,
    initialization(expected: EnginePin) {
      if (!expected || !samePin(pin, expected)) throw new Error("Sealed engine unavailable");
      return current();
    },
    checkReady() { current(); },
    close() { opened = undefined; },
  });
}
