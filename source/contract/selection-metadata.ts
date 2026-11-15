import { createHash } from "node:crypto";
import { z } from "zod";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const selectionStartIdentitySchema = z.strictObject({ version: z.literal(1), key: digest, snapshot: digest });
export type SelectionStartIdentity = z.infer<typeof selectionStartIdentitySchema>;

/** The console can distinguish selected runs without receiving local coordinates or snapshot contents. */
export function selectionStartIdentity(key: string, snapshot: string): SelectionStartIdentity {
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  return { version: 1, key: hash(key), snapshot: hash(snapshot) };
}
