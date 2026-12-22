import { callRefusalReason } from "@counterfact-labs/analysis-core/contracts/call-refusal";
import { request as httpsRequest, type RequestOptions } from "node:https";
import type { ClientRequest, IncomingMessage } from "node:http";
import { requestBoundedResponse } from "../transport/http-response";
import { createConfidentialSpaceClient } from "./confidential-space";
import { createReservations, ReservationError } from "./reservations";

type BillingRequest = (url: URL, options: RequestOptions, receive: (response: IncomingMessage) => void) => ClientRequest;
export type ProductionReservationDependencies = {
  evidence?: ReturnType<typeof createConfidentialSpaceClient>["issueEvidence"];
  request?: BillingRequest;
};

/** Receipt exercises and paid calls share the same destination, TLS checks and request-bound issuer. */
export function createProductionReservations(dependencies: ProductionReservationDependencies = {}) {
  const request = dependencies.request ?? httpsRequest;
  const evidence = dependencies.evidence ?? createConfidentialSpaceClient().issueEvidence;
  return createReservations({ evidence, async exchange(address, body, headers) {
    try {
      const payload = JSON.stringify(body);
      const result = await requestBoundedResponse(receive => request(new URL(address), {
        method: "POST", agent: false, rejectUnauthorized: true, maxHeaderSize: 16 * 1024,
        headers: { ...headers, "content-type": "application/json", accept: "application/json",
          "content-length": Buffer.byteLength(payload), "accept-encoding": "identity" },
      }, receive), { maxBytes: 64 * 1024, timeoutMs: 5000, requestBody: payload,
        validate(response) {
          if (!/^application\/json(?:\s*;|$)/i.test(response.headers["content-type"] ?? "")) throw new Error();
        } });
      const status = result.response.statusCode ?? 0;
      const response: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(result.body));
      if (status !== 200) {
        const refused = status >= 400 && status < 500 || status === 503 && response !== null && typeof response === "object"
          && "code" in response && response.code === "valid_call_refused";
        const reason = callRefusalReason.safeParse(response !== null && typeof response === "object" && "refusalReason" in response ? response.refusalReason : undefined);
        throw new ReservationError(refused ? "refused" : "unavailable", body.action === "authorize" && refused && reason.success ? reason.data : undefined);
      }
      return response;
    } catch (error) { throw error instanceof ReservationError ? error : new ReservationError(); }
  } });
}
