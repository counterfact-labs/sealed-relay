import { createRequire } from "node:module";
import { Socket } from "node:net";
import { stagingNativeSnapshot } from "./staging-native-report";
import type { EngineReadyNative } from "./engine-native-readiness";
import type { AsyncEngineSpawner, ConfinedEngine } from "../packages/core/src/contracts/engine-process";
import { ENGINE_CHANNEL_ADDON_PATH, ENGINE_CONTROL_FD, ENGINE_KILL, ENGINE_SPAWN, type EngineOperation } from "./engine-control.ts";

export type { ConfinedEngine } from "../packages/core/src/contracts/engine-process";

export interface EngineSpawnerNative {
  prepareControl(fd: number): void;
  exchange(fd: number, operation: EngineOperation, id: number): Promise<{ status?: number; id: number; pid: number; fd?: number }>;
  close(fd: number): void;
  readiness?: EngineReadyNative["readiness"];
  stagingSpawn?(fd: number): ReturnType<EngineSpawnerNative["exchange"]>;
  stagingSnapshot?(fd: number, slot: number): Promise<unknown>;
  stagingReadiness?(fd: number): ReturnType<EngineReadyNative["readiness"]>;
}

export interface EngineSpawnerOptions {
  controlFd?: number;
  native?: EngineSpawnerNative;
  openChannel?: (fd: number) => Socket;
  lifetimeMs?: number;
  onUnhealthy: () => void;
}

export class EngineSpawnerBusyError extends Error {
  constructor() { super("Engine spawner busy"); this.name = "EngineSpawnerBusyError"; }
}

const refused = () => new Error("Engine spawner refused");
const validId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= 0x7fffffff;
const abandoned = Symbol("abandoned");

// The bootstrap is the only creator of this descriptor. Never discover it from the environment.
export function createEngineSpawner(options: EngineSpawnerOptions) {
  if (!options || typeof options.onUnhealthy !== "function") throw refused();
  const controlFd = options.controlFd ?? ENGINE_CONTROL_FD;
  if (!validId(controlFd) || controlFd < 3) throw refused();
  const lifetimeMs = options.lifetimeMs ?? 5 * 60 * 1000;
  if (!validId(lifetimeMs)) throw refused();
  const native = options.native ?? createRequire(import.meta.url)(ENGINE_CHANNEL_ADDON_PATH) as EngineSpawnerNative;
  const openChannel = options.openChannel ?? ((fd: number) => new Socket({ fd, readable: true, writable: true }));
  const engines = new Map<number, ConfinedEngine>();
  let accepting = true, broken = false, controlClosed = false, reported = false, readinessAttempted = false;
  let resourceSlots: number | undefined;
  let tail = Promise.resolve(), closing: Promise<void> | undefined;

  // All requests use the same packet channel, so a reply always belongs to its sole pending request.
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = tail.then(task);
    tail = result.then(() => {}, () => {});
    return result;
  }
  function report() {
    if (reported) return;
    reported = true;
    try { options.onUnhealthy(); } catch { /* Health reporting must not interrupt engine cleanup. */ }
  }
  function closeDescriptor(fd: number) {
    try { native.close(fd); } catch { /* Never retry a close: the descriptor number may already be reused. */ }
  }
  function closeControl() {
    if (controlClosed) return;
    controlClosed = true;
    closeDescriptor(controlFd);
  }
  function invalidate() {
    accepting = false; broken = true;
    report();
    // Control loss is the native spawner's unconditional kill-and-reap signal.
    closeControl();
    for (const engine of engines.values()) void engine.close();
  }
  async function kill(id: number) {
    if (broken) return;
    try {
      const result = await native.exchange(controlFd, ENGINE_KILL, id);
      if (result.fd !== undefined) { closeDescriptor(result.fd); throw refused(); }
      if (result.id !== id || !Number.isSafeInteger(result.pid) || result.pid < 0 || result.pid > 0x7fffffff ||
          (result.status !== undefined && result.status !== 0)) throw refused();
    } catch { invalidate(); }
  }
  function close(): Promise<void> {
    if (closing) return closing;
    accepting = false;
    report();
    for (const engine of engines.values()) void engine.close();
    // Pending spawns also discard their descriptor and kill/reap before releasing the queue.
    closing = tail.then(closeControl);
    return closing;
  }

  function spawn(input: Parameters<AsyncEngineSpawner["spawn"]>[0] = {}, staging = false): Promise<ConfinedEngine> {
    const { signal, deadlineMs } = input;
    if (!accepting || deadlineMs !== undefined && (!Number.isSafeInteger(deadlineMs) || deadlineMs <= 0)) return Promise.reject(refused());
    const cancelled = () => signal?.aborted || deadlineMs !== undefined && deadlineMs <= Date.now();
    return enqueue(async () => {
      if (!accepting || cancelled()) throw refused();
      let descriptor: number | undefined;
      try {
        const response = await (staging ? native.stagingSpawn?.(controlFd) ?? Promise.reject(refused()) : native.exchange(controlFd, ENGINE_SPAWN, 0));
        descriptor = response.fd;
        // The native bridge owns wire validation; this client maps its checked status to busy.
        if (validId(response.status) && response.id === 0 && response.pid === 0 && descriptor === undefined) {
          if (!accepting || cancelled()) throw abandoned;
          throw new EngineSpawnerBusyError();
        }
        if (response.status !== undefined && response.status !== 0) throw refused();
        if (!validId(response.id) || !validId(response.pid) || !validId(descriptor) || descriptor < 3 || engines.has(response.id)) throw refused();
        if (!accepting || cancelled()) {
          const fd = descriptor; descriptor = undefined;
          closeDescriptor(fd);
          await kill(response.id);
          throw abandoned;
        }
        const channel = openChannel(descriptor);
        descriptor = undefined;
        if (!accepting || cancelled()) {
          channel.destroy();
          await kill(response.id);
          throw abandoned;
        }
        let cleanup: Promise<void> | undefined, watchdog: ReturnType<typeof setTimeout>;
        const engine: ConfinedEngine = {
          id: response.id, pid: response.pid, channel,
          close() {
            if (cleanup) return cleanup;
            clearTimeout(watchdog);
            signal?.removeEventListener("abort", stop);
            engines.delete(engine.id);
            // Assign before destroying the stream, whose events may request close again.
            cleanup = broken ? Promise.resolve() : enqueue(() => kill(engine.id));
            channel.destroy();
            return cleanup;
          },
        };
        const stop = () => { void engine.close(); };
        const watch = () => {
          const remaining = deadlineMs === undefined ? lifetimeMs : deadlineMs - Date.now();
          if (remaining <= 0) return false;
          watchdog = setTimeout(() => { if (deadlineMs === undefined || !watch()) stop(); }, Math.min(remaining, 0x7fffffff));
          watchdog.unref();
          return true;
        };
        // Expiry before publication still belongs to this exchange, so drain kill without queuing behind ourselves.
        if (!watch()) {
          channel.destroy();
          await kill(engine.id);
          throw abandoned;
        }
        engines.set(engine.id, engine);
        channel.once("close", stop);
        channel.once("error", stop);
        signal?.addEventListener("abort", stop, { once: true });
        return engine;
      } catch (error) {
        if (error === abandoned) throw refused();
        if (error instanceof EngineSpawnerBusyError) throw error;
        if (descriptor !== undefined) closeDescriptor(descriptor);
        invalidate();
        throw refused();
      }
    });
  }

  // Startup readiness installs the native control observer exactly once.
  function readiness(): ReturnType<EngineReadyNative["readiness"]> {
    return enqueue(async () => {
      if (!accepting || readinessAttempted) throw refused();
      readinessAttempted = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        if (!native.readiness) throw refused();
        const observed = await Promise.race([native.readiness(controlFd, invalidate), new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(refused()), 30_000);
        })]);
        if (!accepting) throw refused();
        resourceSlots = observed.readiness.slots;
        return observed;
      } catch { invalidate(); throw refused(); }
      finally { clearTimeout(timer); }
    });
  }

  try { native.prepareControl(controlFd); } catch { invalidate(); throw refused(); }
  return { spawn, close, readiness,
    stagingSpawn: (input: Parameters<AsyncEngineSpawner["spawn"]>[0] = {}) => spawn(input, true),
    stagingReadiness: () => enqueue(async () => {
      if (!accepting || !native.stagingReadiness) throw refused();
      try { return await native.stagingReadiness(controlFd); }
      catch { invalidate(); throw refused(); }
    }),
    stagingSnapshot: (slot: number) => enqueue(async () => {
      if (!accepting || !Number.isInteger(slot) || slot < 0 || resourceSlots === undefined || slot >= resourceSlots || !native.stagingSnapshot) throw refused();
      let value: ReturnType<typeof stagingNativeSnapshot.parse> | undefined;
      try {
        const response = await native.stagingSnapshot(controlFd, slot);
        // The native bridge returns only a status for a checked request failure.
        const requestError = response !== null && typeof response === "object" && Object.keys(response).length === 1 &&
          "status" in response && validId(response.status);
        if (!requestError) {
          value = stagingNativeSnapshot.parse(response);
          if (value.slot !== slot) throw refused();
        }
      } catch { invalidate(); throw refused(); }
      if (!value) throw refused();
      return value;
    }),
  };
}
