import { randomUUID } from "node:crypto";
import { RELAY_HEALTH_VERSION, relayHealthRequest, relayHealthResponse, relayHealthRelease, relayHealthFilesystem,
  type RelayHealthResponse, type RelayHealthRelease, type RelayHealthFilesystem } from "../contract/messages";
import { relayHealthBinding } from "../contract/health-binding.ts";
import { stagingCarrierPayload, stagingEvidenceBinding } from "../contract/staging-evidence-binding";
import { carrierRecipient, sealPrivateCarrier, type CarrierRecipient } from "../transport/private-carrier";
import { parseStagingNativeReport, type StagingNativeAcceptance } from "./staging-native-report";

const processBootId = randomUUID();
const challengeLifetimeMs = 300_000;
const maxChallenges = 1024;
const maxPendingEvidence = 4;

export type HealthEvidenceBinding = ReturnType<typeof relayHealthBinding>;

/** The Google owner verifies signature, production policy, expiry, audience and nonces. */
export type HealthEvidenceOwner = {
  issueEvidence(binding: HealthEvidenceBinding): Promise<string>;
  verifyEvidence(evidence: string, binding: HealthEvidenceBinding): Promise<void>;
};

export function createHealthHandler(options: { evidence: HealthEvidenceOwner; release: RelayHealthRelease;
  measure(): Promise<RelayHealthFilesystem>; now?: () => number;
  staging?: { recipient: CarrierRecipient; tokenAudience: string; nativeReport?: StagingNativeAcceptance; nativePolicySha256?: string;
    issueFederationToken(binding: HealthEvidenceBinding): Promise<string> } }) {
  const release = relayHealthRelease.parse(options.release);
  const recipient = options.staging && carrierRecipient.parse(options.staging.recipient);
  const nativeReport = options.staging?.nativeReport && Object.freeze({ ...options.staging.nativeReport });
  if (nativeReport ? !options.staging?.nativePolicySha256 : options.staging?.nativePolicySha256 !== undefined) throw new Error("Native staging report required");
  if (nativeReport) parseStagingNativeReport(nativeReport, options.staging!.nativePolicySha256);
  const challenges = new Map<string, number>();
  let pendingEvidence = 0;
  const now = options.now ?? Date.now;
  const failure = (code: "bad_request" | "unavailable"): RelayHealthResponse => ({ version: RELAY_HEALTH_VERSION, ok: false, code });

  return async (input: unknown, exportedKeyMaterial?: Uint8Array): Promise<RelayHealthResponse> => {
    try {
      const parsed = relayHealthRequest.safeParse(input);
      if (!parsed.success) return failure("bad_request");
      if (parsed.data.stagingCarrier && (!recipient || parsed.data.channelBound)) return failure("bad_request");
      if (parsed.data.channelBound && !exportedKeyMaterial) return failure("unavailable");
      const time = now();
      for (const [challenge, expiresAt] of challenges) {
        if (expiresAt <= time) challenges.delete(challenge);
      }
      const { challenge } = parsed.data;
      if (challenges.has(challenge)) return failure("bad_request");
      if (challenges.size >= maxChallenges || pendingEvidence >= maxPendingEvidence) return failure("unavailable");
      // Consume before measuring or awaiting the launcher, so concurrent probes cannot reuse a challenge.
      challenges.set(challenge, time + challengeLifetimeMs);
      // Retain this slot until the owner settles, even after the replay window expires.
      pendingEvidence++;
      try {
        const filesystem = relayHealthFilesystem.parse(await options.measure());
        const binding = relayHealthBinding({ challenge, bootId: processBootId, facts: { ...release, ...filesystem } },
          parsed.data.channelBound ? exportedKeyMaterial : undefined);
        const evidence = await options.evidence.issueEvidence(binding);
        const response = relayHealthResponse.parse({ version: RELAY_HEALTH_VERSION, ok: true,
          bootId: processBootId, challenge, release, filesystem, evidence });
        await options.evidence.verifyEvidence(evidence, binding);
        if (parsed.data.stagingCarrier && options.staging && recipient) {
          const carrierBinding = stagingEvidenceBinding({ challenge, bootId: processBootId, facts: { ...release, ...filesystem } },
            options.staging.tokenAudience, recipient.sha256, nativeReport?.sha256);
          const pki = await options.evidence.issueEvidence(carrierBinding);
          await options.evidence.verifyEvidence(pki, carrierBinding);
          const oidc = await options.staging.issueFederationToken(carrierBinding);
          const plaintext = Buffer.from(JSON.stringify(stagingCarrierPayload.parse({ version: 1, pki, oidc, ...(nativeReport ? { nativeReport } : {}) })));
          try { return relayHealthResponse.parse({ ...response, stagingCarrier: sealPrivateCarrier(plaintext, recipient, carrierBinding),
            ...(nativeReport ? { stagingNativeReportSha256: nativeReport.sha256 } : {}) }); }
          finally { plaintext.fill(0); }
        }
        return response;
      } finally { pendingEvidence--; }
    } catch {
      // Launcher, validation and nested provider errors may contain secrets.
      return failure("unavailable");
    }
  };
}
