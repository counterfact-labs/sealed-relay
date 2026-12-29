import { z } from "zod";
import { relayHealthRequest, relayHealthRelease, relayHealthFilesystem } from "./messages.ts";
import { relayHealthBindingValue } from "./health-binding-value.ts";

export { relayHealthBindingValue } from "./health-binding-value.ts";

const healthBindingInput = relayHealthRequest.pick({ challenge: true }).extend({
  bootId: z.uuid(),
  facts: relayHealthRelease.extend(relayHealthFilesystem.shape).strict(),
}).strict();

/** The producer and external verifier must bind exactly the same release and measured facts. */
export function relayHealthBinding(input: unknown, exportedKeyMaterial?: Uint8Array) {
  return relayHealthBindingValue(healthBindingInput.parse(input), exportedKeyMaterial);
}
