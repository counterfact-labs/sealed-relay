import { z } from "zod";

// Public data only; deciding activity remains inside the analysis engine.
export const findingActivitySchema = z.strictObject({
  state: z.enum(["active", "dead", "switched_off"]),
  gate: z.string().nullable(), reason: z.string(),
  evidence: z.array(z.strictObject({ path: z.string(), line: z.number(), excerpt: z.string() })),
});
export type FindingActivity = z.infer<typeof findingActivitySchema>;
