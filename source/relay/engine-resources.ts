import { stableStringify } from "../packages/core/src/llm/stable-json";
import { ENGINE_SPAWNER_CONTRACT } from "../contract/engine";
import { engineResourceSchemas, type EngineResourcePolicy } from "../packages/core/src/contracts/engine-resources";

export const engineResourcePolicySchema = engineResourceSchemas(ENGINE_SPAWNER_CONTRACT).policy.refine(policy => policy.swapMaxBytes === 0);

export function validateEngineResourcePolicy(value: unknown): EngineResourcePolicy {
  return Object.freeze(engineResourcePolicySchema.parse(value));
}

/** These bytes are shared by the native build, image inventory and readiness comparison. */
export function engineResourcePolicyBytes(value: unknown): Buffer {
  return Buffer.from(stableStringify(validateEngineResourcePolicy(value)));
}
