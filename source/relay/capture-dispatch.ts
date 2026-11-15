import { pacificTime } from "../contract/pacific-time";
import { captureDispatchRequest, providerDispatchFacts, dispatchBinding, dispatchRequestHash } from "../contract/capture-dispatch";
import type { createRelayRuntime } from "./handle";
import type { EvidenceBinding } from "../gatekeeper/channel-binding";

export function createCaptureDispatch(options: {
  execute: ReturnType<typeof createRelayRuntime>["execute"];
  evidence(binding: EvidenceBinding): Promise<string>; now?: () => number;
}) {
  return async (value: unknown, connectionId: string, beforeSend?: () => void) => {
    const input = captureDispatchRequest.parse(value);
    const stopped = new Error("capture-dispatch");
    let receipt: { facts: ReturnType<typeof providerDispatchFacts.parse>; evidence: string } | undefined;
    try {
      await options.execute(input.request, connectionId, beforeSend, async attemptId => {
        const facts = providerDispatchFacts.parse({ evidenceMode: "production",
          checkId: input.checkId, workspaceId: input.workspaceId, ledgerId: input.ledgerId,
          challenge: input.challenge, bundleVersion: input.request.bundleVersion,
          requestSha256: dispatchRequestHash(input.request), audienceMode: "default", retries: 0,
          providerDispatchLimit: 1, dispatched: 1, barrier: "closed",
          observedAtPacific: pacificTime((options.now ?? Date.now)() / 1000, "milliseconds"),
          dispatch: { checkId: input.checkId, reservationId: input.request.reservationId,
            callId: input.request.callId, attemptId, retry: 0 } });
        receipt = { facts, evidence: await options.evidence(dispatchBinding({ facts })) };
        throw stopped;
      });
    } catch (error) { if (error !== stopped) throw new Error("capture-dispatch"); }
    if (!receipt) throw new Error("capture-dispatch");
    return receipt;
  };
}
