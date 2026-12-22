import { performance } from "node:perf_hooks";
import { setImmediate } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import type { ConfinedEngine, createEngineSpawner } from "./engine-spawner";
import { engineResourcePolicyBytes, validateEngineResourcePolicy } from "./engine-resources";
import { engineHash } from "../bundle/seal/engine";
import { STAGING_NATIVE_ACCEPTANCE_MAX_MS, stagingNativeProbes, completeStagingNativeReport, type StagingNativeReport, type StagingNativeAcceptance } from "./staging-native-report";

type Spawner = Pick<ReturnType<typeof createEngineSpawner>, "stagingSpawn" | "stagingSnapshot" | "stagingReadiness">;
const refused = () => new Error("Native staging acceptance refused");

// The fixed child emits bounded lines; one outstanding command owns each response.
function childChannel(engine: ConfinedEngine, deadline: number) {
  const lines: unknown[] = [];
  let pending = "", ended = false, waiting: (() => void) | undefined;
  const finish = () => { ended = true; waiting?.(); };
  engine.channel.on("error", finish); engine.channel.on("close", finish);
  engine.channel.on("data", (chunk: Buffer) => {
    try {
      pending += chunk.toString("utf8");
      if (pending.length > 16384) throw refused();
      let newline: number;
      while ((newline = pending.indexOf("\n")) >= 0) {
        if (lines.length >= 2) throw refused();
        lines.push(JSON.parse(pending.slice(0, newline))); pending = pending.slice(newline + 1);
      }
      if (lines.length) waiting?.();
    } catch { finish(); engine.channel.destroy(); }
  });
  async function next(): Promise<unknown | undefined> {
    if (!lines.length && !ended) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try { await Promise.race([new Promise<void>(resolve => { waiting = resolve; }), new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(refused()), Math.max(1, Math.min(10000, deadline - performance.now())));
      })]); } finally { clearTimeout(timer); waiting = undefined; }
    }
    if (performance.now() >= deadline) throw refused();
    return lines.shift();
  }
  return { next, async command(command: string) { if (ended) throw refused(); engine.channel.write(`${command}\n`); return next(); } };
}

/** Startup-only fixed schedule. All native evidence comes from the same admitted production spawner. */
export async function runStagingNativeAcceptance(input: { spawner: Spawner; policy: unknown; policySha256: string }) {
  const policy = validateEngineResourcePolicy(input.policy), started = performance.now(), deadline = started + STAGING_NATIVE_ACCEPTANCE_MAX_MS;
  if (policy.slots < 2 || input.policySha256 !== engineHash(engineResourcePolicyBytes(policy))) throw refused();
  const active = new Set<ConfinedEngine>();
  let completed: StagingNativeAcceptance | undefined, failed = false;
  const controller = new AbortController();
  function remaining() {
    const value = deadline - performance.now();
    if (value <= 0) throw refused();
    return value;
  }
  async function withinDeadline<T>(run: () => Promise<T>): Promise<T> {
    const budget = remaining();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const value = await Promise.race([run(), new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(refused()), budget);
      })]);
      remaining();
      return value;
    } finally { clearTimeout(timer); }
  }
  const snapshot = (slot: number) => withinDeadline(() => input.spawner.stagingSnapshot(slot));
  async function spawn() {
    const engine = await withinDeadline(async () => {
      const child = await input.spawner.stagingSpawn({ signal: controller.signal, deadlineMs: Date.now() + Math.ceil(remaining()) });
      // A native exchange can finish after the timer; its late child still needs an owner.
      if (failed) { await child.close(); throw refused(); }
      active.add(child);
      return child;
    });
    const channel = childChannel(engine, deadline);
    if (!isDeepStrictEqual(await withinDeadline(() => channel.next()), { ready: 1 })) throw refused();
    for (let slot = 0; slot < policy.slots; slot++) {
      const sample = await snapshot(slot);
      if (sample.id === engine.id && sample.pid === engine.pid && sample.members === 1) return { engine, channel, identity: { id: engine.id, pid: engine.pid, slot }, sample };
    }
    throw refused();
  }
  async function close(engine: ConfinedEngine) { await withinDeadline(() => engine.close()); active.delete(engine); }
  try {
    const sibling = await spawn();
    const probes = stagingNativeProbes.parse(await withinDeadline(() => sibling.channel.command(`probe ${process.pid}`)));
    const cycles: StagingNativeReport["cycles"] = [];
    for (const [index, kind] of (["arraybuffer", "native", "memfd", "arraybuffer", "native", "memfd"] as const).entries()) {
      const child = await spawn(), before = await snapshot(child.identity.slot);
      let died = false;
      const steps = Math.min(8192, Math.ceil(policy.memoryMaxBytes / (8 * 1024 * 1024)) * 2 + 16);
      for (let step = 1; step <= steps; step++) {
        const response = await withinDeadline(() => child.channel.command(kind));
        if (response === undefined) { died = true; break; }
        if (!isDeepStrictEqual(response, { bytes: step * 8 * 1024 * 1024 })) throw refused();
      }
      if (!died) throw refused();
      await close(child.engine);
      const after = await snapshot(child.identity.slot);
      // A manually signalled child, V8 abort or ENOMEM never satisfies this check.
      if (after.oomKill <= before.oomKill || after.waitStatus !== 9 || after.lastId !== child.engine.id ||
        after.lastPid !== child.engine.pid || after.members || after.id || after.pid) throw refused();
      if (!isDeepStrictEqual(await withinDeadline(() => sibling.channel.command(`ping ${index + 1}`)), { pong: index + 1 })) throw refused();
      await withinDeadline(() => setImmediate());
      const replacement = await spawn();
      if (!isDeepStrictEqual(await withinDeadline(() => replacement.channel.command(`ping ${index + 1}`)), { pong: index + 1 })) throw refused();
      cycles.push({ kind, child: child.identity, before, after, replacement: replacement.identity,
        replacementSample: replacement.sample, siblingReply: index + 1, loaderReply: index + 1 });
      await close(replacement.engine);
    }
    await close(sibling.engine);
    const final = await withinDeadline(() => input.spawner.stagingReadiness());
    if (!isDeepStrictEqual(final.policy, policy) || final.readiness.policySha256 !== input.policySha256) throw refused();
    const durationMs = Math.ceil(performance.now() - started);
    if (durationMs > STAGING_NATIVE_ACCEPTANCE_MAX_MS) throw refused();
    completed = completeStagingNativeReport({ version: 1, suite: "staging-native-v1", policy, policySha256: input.policySha256,
      durationMs, probes, sibling: sibling.identity, cycles, finalPolicySha256: final.readiness.policySha256 });
  } catch { failed = true; controller.abort(); }
  finally {
    if (active.size) {
      // Start every close even when the deadline has expired; no late rejection can escape.
      const cleanup = Promise.allSettled([...active].map(engine => Promise.resolve().then(() => engine.close())));
      try { const results = await withinDeadline(() => cleanup); failed ||= results.some(result => result.status === "rejected"); }
      catch { failed = true; }
    }
  }
  if (failed || !completed) throw refused();
  return completed;
}
