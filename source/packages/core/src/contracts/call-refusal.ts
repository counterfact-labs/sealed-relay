import { z } from "zod";

export const callRefusalReason = z.enum(["budget", "policy", "free_cap"]);
export type CallRefusalReason = z.infer<typeof callRefusalReason>;

/** Only the authenticated console can classify an authorization refusal. */
export class CallRefusalError extends Error {
  readonly code = "reservation";
  constructor(readonly refusalReason: CallRefusalReason) {
    super("Relay call authorization refused");
  }
}
