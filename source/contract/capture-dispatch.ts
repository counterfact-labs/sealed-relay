import { createHash } from "node:crypto";
import { z } from "zod";
import { stableStringify } from "@counterfact-labs/analysis-core/llm/stable-json";
import { relayRequest } from "./messages";

export const captureDispatchRequest = z.strictObject({ request: relayRequest,
  checkId: z.uuid(), ledgerId: z.uuid(), workspaceId: z.uuid(),
  challenge: z.string().regex(/^[a-f0-9]{64}$/) });
export const providerDispatchFacts = captureDispatchRequest.omit({ request: true }).extend({
  evidenceMode: z.literal("production"), bundleVersion: z.string().min(1),
  requestSha256: z.string().regex(/^[a-f0-9]{64}$/),
  audienceMode: z.literal("default"), retries: z.literal(0), providerDispatchLimit: z.literal(1),
  dispatched: z.literal(1), barrier: z.literal("closed"),
  observedAtPacific: z.iso.datetime({ offset: true }),
  dispatch: z.strictObject({ checkId: z.uuid(), reservationId: z.uuid(), callId: z.uuid(), attemptId: z.uuid(), retry: z.literal(0) }),
}).refine(value => value.checkId === value.dispatch.checkId);
export const providerDispatchReceipt = z.strictObject({ facts: providerDispatchFacts,
  evidence: z.string().min(1).max(32 * 1024) });
export const dispatchRequestHash = (value: unknown) => createHash("sha256").update(stableStringify(relayRequest.parse(value))).digest("hex");

/** Attestation authenticates identities and the closed barrier, never customer content. */
export function dispatchBinding(value: { facts: unknown }) {
  const facts = providerDispatchFacts.parse(value.facts);
  return { audience: "counterfact-capture-dispatch",
    nonces: [facts.challenge, createHash("sha256").update(stableStringify(facts)).digest("hex")] };
}
