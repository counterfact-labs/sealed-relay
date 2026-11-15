import { z } from "zod";

const positive = z.number().int().positive().safe();
const slots = positive.max(32);

/** The control owner supplies its version; measured values arrive with the reviewed image. */
export function engineResourceSchemas(controlContract: number) {
  positive.parse(controlContract);
  const policy = z.strictObject({ version: z.literal(1), mechanism: z.literal("cgroup-v2"), memoryMaxBytes: positive,
    hostMemoryBudgetBytes: positive, loaderHeadroomBytes: positive,
    swapMaxBytes: z.number().int().nonnegative().safe(), oomGroup: z.literal(true), slots,
    controlContract: z.literal(controlContract) }).refine(value =>
      BigInt(value.slots) * BigInt(value.memoryMaxBytes) + BigInt(value.loaderHeadroomBytes) <= BigInt(value.hostMemoryBudgetBytes));
  const readiness = z.strictObject({ policySha256: z.string().regex(/^[a-f0-9]{64}$/), memoryEnforced: z.literal(true), slots });
  return { policy, readiness };
}
export type EngineResourcePolicy = Readonly<z.infer<ReturnType<typeof engineResourceSchemas>["policy"]>>;
export type ResourceReadiness = Readonly<z.infer<ReturnType<typeof engineResourceSchemas>["readiness"]>>;
