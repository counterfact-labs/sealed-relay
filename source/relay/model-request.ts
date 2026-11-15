import { z } from "zod";
import { EFFORTS, THINKING_MODES } from "@counterfact-labs/analysis-core/llm/types";
import { ProviderRequestRefused } from "../adapters/anthropic";

export { ProviderRequestRefused };

const textBlock = z.strictObject({ type: z.literal("text"), text: z.string(),
  cache_control: z.strictObject({ type: z.literal("ephemeral") }).optional() });
const input = z.strictObject({
  model: z.string().min(1),
  system: z.string().optional(),
  messages: z.array(z.strictObject({ role: z.literal("user"), content: z.union([z.string(), z.array(textBlock).min(1)]) })).length(1),
  thinking: z.strictObject({ type: z.enum(THINKING_MODES) }).optional(),
  output_config: z.strictObject({ format: z.strictObject({ type: z.literal("json_schema"), schema: z.record(z.string(), z.unknown()) }),
    effort: z.enum(EFFORTS).optional() }),
});
const generation = input.extend({ max_tokens: z.number().int().positive().safe(), stream: z.boolean().optional() });

/** Inspect the serialized SDK request, so new SDK fields cannot silently expand provider access. */
export function createProviderFetch(providerAddress: string, fetch: typeof globalThis.fetch = globalThis.fetch): typeof globalThis.fetch {
  return async (destination, init) => {
    try {
      // The SDK supplies URL strings. Refuse Request streams rather than send an unchecked second body.
      if (typeof destination !== "string" && !(destination instanceof URL)) throw new Error();
      const url = new URL(String(destination));
      if (url.origin !== providerAddress || url.username || url.password || url.hash || url.search || init?.method !== "POST" ||
        typeof init.body !== "string") throw new Error();
      for (const name of new Headers(init.headers).keys()) if (/beta/i.test(name)) throw new Error();
      const body: unknown = JSON.parse(init.body);
      if (url.pathname === "/v1/messages") generation.parse(body);
      // Counting is a separate unpaid admission operation; it cannot generate answers or invoke tools.
      else if (url.pathname === "/v1/messages/count_tokens") input.parse(body);
      else throw new Error();
    } catch { throw new ProviderRequestRefused(); }
    return fetch(destination, { ...init, redirect: "error" });
  };
}
