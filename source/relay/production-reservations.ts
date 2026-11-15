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
          if (response.statusCode !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers["content-type"] ?? "")) throw new Error();
        } });
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(result.body));
    } catch { throw new ReservationError(); }
  } });
}
