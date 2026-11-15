import { relayRawClockSetting } from "../contract/runtime-environment.ts";

const maxOffsetMs = 5 * 60_000;
const refreshMs = 60_000;
const maxSampleAgeMs = 2 * 60_000;
const maxRoundTripMs = 4000;
const retryMs = [5000, 15_000];

export type ReportingClock = { now(): number; capture(): () => number; isHealthy(): boolean };

/** Raw mode preserves wall-clock jumps, including within an attempt. */
export function rawRelayClock(now: () => number = Date.now): ReportingClock {
  return { now, capture: () => now, isHealthy: () => true };
}

export function assertClockOffset(epochMs: number, wallMs: number): void {
  if (!Number.isFinite(epochMs) || !Number.isFinite(wallMs) || Math.abs(epochMs - wallMs) > maxOffsetMs) {
    throw new Error("Relay clock unavailable");
  }
}

/** Only authenticated samples may enter this owner. Wall time bounds the correction, never the elapsed time. */
export async function createRelayClock(options: { source(): Promise<number>; env?: NodeJS.ProcessEnv;
  wallNow?: () => number; monotonicNow?: () => number }) {
  const wallNow = options.wallNow ?? Date.now;
  const monotonicNow = options.monotonicNow ?? (() => performance.now());
  if ((options.env ?? process.env)[relayRawClockSetting.name] === relayRawClockSetting.value) {
    return { ...rawRelayClock(wallNow), isHealthy: () => true, refresh: async () => {}, close() {} };
  }
  let offset = 0, lower = -Infinity, upper = Infinity, lastSample = 0, sampled = false, closed = false, failures = 0;
  let best = { roundTrip: Infinity, offset: 0 };
  let timer: NodeJS.Timeout | undefined, refreshing: Promise<void> | undefined;
  const value = () => offset + monotonicNow();
  const now = () => Math.round(value());
  function refresh(): Promise<void> {
    if (refreshing) return refreshing;
    if (closed) return Promise.reject(new Error("Relay clock unavailable"));
    clearTimeout(timer);
    refreshing = (async () => {
      try {
        const start = monotonicNow(), wall = wallNow();
        const sample = await options.source();
        const end = monotonicNow(), elapsed = end - start;
        if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > maxRoundTripMs) throw new Error();
        // The source bounds candidate time before authentication; this bounds any authenticated
        // source at the request midpoint, including transit time and injected sources.
        assertClockOffset(sample, wall + elapsed / 2);
        if (closed) throw new Error();
        const sampleLower = sample - end, sampleUpper = sample + 1000 - start;
        if (sampleLower > upper || sampleUpper < lower) {
          lower = sampleLower; upper = sampleUpper;
          best = { roundTrip: Infinity, offset: 0 };
        } else {
          lower = Math.max(lower, sampleLower); upper = Math.min(upper, sampleUpper);
        }
        // Whole-second issue times describe a window; its midpoint removes the rounding bias.
        if (elapsed < best.roundTrip) best = { roundTrip: elapsed, offset: sample + 500 - (start + end) / 2 };
        if (!sampled || offset < lower || offset > upper) offset = Math.max(lower, Math.min(upper, best.offset));
        lastSample = end;
        sampled = true;
        failures = 0;
      } catch {
        failures++;
        throw new Error("Relay clock unavailable");
      } finally {
        refreshing = undefined;
        if (!closed) {
          timer = setTimeout(() => { void refresh().catch(() => {}); }, failures ? retryMs[Math.min(failures, retryMs.length) - 1] : refreshMs);
          timer.unref();
        }
      }
    })();
    return refreshing;
  }
  const close = () => { closed = true; clearTimeout(timer); };
  for (let attempt = 0; attempt < 3; attempt++) {
    try { await refresh(); break; }
    catch (error) { if (attempt === 2) { close(); throw error; } }
  }
  return { now, capture() {
    // A refresh may move epoch time in either direction; an active interval keeps its original anchor.
    const epochStart = value(), monotonicStart = monotonicNow();
    return () => Math.round(epochStart + monotonicNow() - monotonicStart);
  }, isHealthy: () => sampled && !closed && monotonicNow() - lastSample < maxSampleAgeMs, refresh, close };
}

export type RelayClock = Awaited<ReturnType<typeof createRelayClock>>;
