import { createHash } from "node:crypto";
import type { ExecutionRequest } from "./execution-request";

/** Create one owner per source executor or child/host boundary, never across analyses. */
export function createModelCallIdentities({ mintId }: { mintId: () => string }) {
  const identities = new Map<string, Set<string>>();
  const originals = new WeakMap<object, Set<string>>();
  const logicalCalls = new Map<string, { identity: string; fingerprint: string; retry: number }>();
  let callCount = 0;

  return {
    // String keys are model.logicalCallId values validated by engine-process.ts; retry uses that schema's count.
    resolve({ snapshot, originalKey, retry }: { snapshot: ExecutionRequest; originalKey: object | string; retry: number }): string {
      const fingerprint = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
      const logical = typeof originalKey === "string" ? logicalCalls.get(originalKey) : undefined;
      const matching = identities.get(fingerprint);
      if (retry > 0) {
        if (typeof originalKey === "string") {
          // A serialized retry must name its own first invocation, even for identical requests.
          // A retry view can send the same ordinal again; only lower ordinals are stale.
          if (!logical || logical.fingerprint !== fingerprint || retry < logical.retry) throw new Error("Ambiguous relay call identity");
          logical.retry = retry;
          return logical.identity;
        }
        const original = originals.get(originalKey);
        const candidates = original ? [...original].filter(id => matching?.has(id)) : [...matching ?? []];
        if (candidates.length !== 1) throw new Error("Ambiguous relay call identity");
        return candidates[0];
      }
      if (logical) throw new Error("Ambiguous relay call identity");
      if (callCount >= 4096) throw new Error("Relay call limit reached");
      const identity = mintId();
      callCount++;
      if (typeof originalKey === "string") {
        logicalCalls.set(originalKey, { identity, fingerprint, retry });
      } else {
        identities.set(fingerprint, new Set([...matching ?? [], identity]));
        originals.set(originalKey, new Set([...originals.get(originalKey) ?? [], identity]));
      }
      return identity;
    },
  };
}
