import { createHash } from "node:crypto";
import { analysisFailure, analysisManifest, analysisCancel, type AnalysisManifest } from "../packages/core/src/contracts/relay-analysis";
import { readLimits } from "../packages/core/src/conventions/read-limits";
import { PREVIOUS_ANALYSIS_BYTES } from "../packages/core/src/contracts/analysis-context";
import { createAnalysisDelivery } from "./analysis-delivery";
import type { AnalysisHostPorts, AnalysisSessionPorts } from "./production-runtime-types";

type File = AnalysisManifest["files"][number];
type Outcome = Awaited<ReturnType<AnalysisSessionPorts["reads"]["read"]>>[number];

/** One queue owns customer exchanges and carriers; preparation has only unpaid connection authority. */
export function createProductionAnalysisPorts(input: AnalysisHostPorts): AnalysisSessionPorts {
  const { lifetime } = input, startedAt = performance.now();
  const limits = readLimits(input.start.settings);
  const known = new Map<string, File>(), cache = new Map<string, Outcome>();
  const previousIds = new Set(input.start.context.previousAnalysis?.parts.map(file => file.id));
  let tail = Promise.resolve(), closed = false, retainedBytes = 0, previousBytes = 0, sourceFiles = 0;
  const fail = () => analysisFailure("bad_request");
  function current() {
    if (closed) throw analysisFailure("cancelled");
    input.signal.throwIfAborted(); input.valid();
    if (lifetime.now() >= lifetime.expiresMs || !lifetime.paid && lifetime.now() >= lifetime.unpaidDeadlineMs) throw analysisFailure("unavailable");
  }
  function remember(files: readonly File[], previousParts = false) {
    for (const file of files) {
      const previous = known.get(file.id);
      if (previous && (previous.size !== file.size || previous.hash !== file.hash)) throw fail();
      if (previousIds.has(file.id) !== previousParts) throw fail();
      if (!previous && !previousParts && ++sourceFiles > limits.archive.files) throw fail();
      known.set(file.id, file);
    }
  }
  remember(input.start.manifest.files);
  remember(input.start.context.previousAnalysis?.parts ?? [], true);
  const serialize = <T>(operation: () => Promise<T>): Promise<T> => {
    const work = tail.then(() => { current(); return operation(); });
    tail = work.then(() => {}, () => {});
    return work;
  };
  const carrier = createAnalysisDelivery({ clientSettings: input.start.settings, identity: analysisCancel.strip().parse(input.envelope()), delivery: input.delivery,
    onPending: deadline => lifetime.expireAt(Math.min(lifetime.expiresMs, deadline)) });
  const delivery: ReturnType<typeof createAnalysisDelivery> = { resume: carrier.resume,
    run(value) {
      return serialize(async () => {
        // Authorization removes the idle timer only for this attempt; rejected unpaid work restores it.
        lifetime.expireAt(lifetime.expiresMs);
        return carrier.run({ ...value, sequence: () => input.envelope().sequence,
          async execute() {
            current();
            const prepared = await value.execute();
            lifetime.paid ||= prepared.attemptId !== undefined;
            current();
            if (!lifetime.paid) lifetime.expireAt(lifetime.unpaidDeadlineMs);
            return prepared;
          } });
      });
    },
    async close() { closed = true; cache.clear(); known.clear(); await carrier.close(); },
  };
  return {
    lifetime, ...(input.costCurveLifetime ? { costCurveLifetime: input.costCurveLifetime } : {}),
    reads: { signal: input.signal,
      list: cursor => serialize(async () => {
        const reply = await input.exchange({ type: "need_listing", cursor });
        current();
        if (reply.type !== "listing") throw fail();
        const manifest = analysisManifest.parse(reply.manifest);
        if (manifest.snapshot !== input.start.manifest.snapshot || manifest.commit !== input.start.manifest.commit || manifest.cursor === cursor) throw fail();
        remember(manifest.files);
        return { ...manifest, entriesVisited: manifest.entriesVisited ?? manifest.files.length, truncated: manifest.truncated ?? false };
      }),
      read: files => serialize(async () => {
        const result: Outcome[] = [];
        if (new Set(files.map(file => file.id)).size !== files.length) throw fail();
        for (const file of files) {
          const captured = known.get(file.id);
          if (!captured || captured.size !== file.size || captured.hash !== file.hash) throw fail();
          let outcome = cache.get(file.id);
          if (!outcome) {
            const previousPart = previousIds.has(file.id);
            if (file.size > (previousPart ? PREVIOUS_ANALYSIS_BYTES - previousBytes : limits.archive.bytes - retainedBytes)) throw fail();
            const pieces: Buffer[] = [];
            let offset = 0;
            const hash = createHash("sha256");
            // Empty files have no legal nonempty byte range and need no customer exchange.
            while (offset < file.size) {
              const reply = await input.exchange({ type: "need_files", reads: [{ id: file.id, range: { startByte: offset, endByte: file.size } }] });
              current();
              if (reply.type !== "files" || !reply.files.length) throw fail();
              for (const part of reply.files) {
                if (part.id !== file.id || outcome) throw fail();
                if ("refused" in part) {
                  if (offset || reply.files.length !== 1) throw fail();
                  outcome = { id: file.id, text: null, bytesRead: 0, refusal: part.refused };
                  break;
                }
                const bytes = Buffer.from(part.text, "utf8"), end = offset + bytes.length;
                if (!bytes.length || part.startByte !== offset || end > file.size || part.hash !== file.hash || part.complete !== (end === file.size)) throw fail();
                hash.update(bytes); pieces.push(bytes); offset = end;
              }
              if (outcome) break;
            }
            if (!outcome) {
              if (hash.digest("hex") !== file.hash) throw fail();
              outcome = { id: file.id, text: Buffer.concat(pieces).toString("utf8"), bytesRead: file.size };
              if (previousPart) previousBytes += file.size;
              else retainedBytes += file.size;
            }
            cache.set(file.id, outcome);
          }
          result.push(outcome);
        }
        return result;
      }),
    },
    progress: { signal: input.signal, assertHeld: current, elapsedMs: async () => { current(); return performance.now() - startedAt; },
      async checkpoint() { current(); } },
    calls: {
      connectionId: input.connectionId,
      get reservationId() { return input.reservation().reservationId; },
      get reservationToken() { return input.reservation().reservationToken; },
      delivery, nextSequence: () => input.envelope().sequence,
      async publish(frames) { for (const frame of frames) { current(); await input.exchange(frame, delivery.resume); current(); } },
    },
  };
}
