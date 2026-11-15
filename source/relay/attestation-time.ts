import { randomBytes } from "node:crypto";
import { RELAY_CHANNEL_AUDIENCE } from "../contract/messages.ts";
import { unverifiedEvidenceIssueTime, verifyWorkloadEvidence, type EvidenceBinding, type WorkloadPolicy } from "../gatekeeper/production-attestation.ts";
import { assertClockOffset } from "./clock.ts";

/** A new nonce forces a fresh issuance; cached tokens cannot set this process's clock. */
export function createAttestationTimeSource(options: { issueEvidence(binding: EvidenceBinding): Promise<string>;
  workloadPolicy: WorkloadPolicy; wallNow?: () => number }) {
  return async (): Promise<number> => {
    try {
      const binding = { audience: RELAY_CHANNEL_AUDIENCE, nonces: [randomBytes(32).toString("hex")] };
      const token = await options.issueEvidence(binding);
      const iat = unverifiedEvidenceIssueTime(token);
      assertClockOffset(iat * 1000, (options.wallNow ?? Date.now)());
      // Bootstrap certificate/claim time checks at the bounded candidate time. It becomes a time sample
      // only after the pinned Google chain, signature, workload and fresh nonce all authenticate it.
      const verified = await verifyWorkloadEvidence(token, binding, options.workloadPolicy, iat);
      return verified.iat * 1000;
    } catch { throw new Error("Relay clock unavailable"); }
  };
}
