import type { KeyObject } from "node:crypto";
import { enginePin, type EnginePin } from "../../contract/engine";
import { stableStringify } from "@counterfact-labs/analysis-core/llm/stable-json";
import { verifyPinnedEngineArtifact, deserialiseEngine, type EngineProgram } from "./engine";
import { decrypt } from "./encryption";
import type { KeyService } from "./key-service";
import { freezeData } from "./freeze";

/** Authentication and the compiled image pin precede key release. Loading executable code belongs to sealed startup. */
export async function openEngine(value: unknown, options: EnginePin & {
  verificationKey: KeyObject; keyService: KeyService;
}): Promise<EngineProgram> {
  let key: Uint8Array | undefined, plaintext: Buffer | undefined;
  try {
    const pin = enginePin.strip().parse(options);
    const artifact = verifyPinnedEngineArtifact(value, options.verificationKey, pin);
    key = await options.keyService.unwrapKey(artifact.wrappedKey);
    plaintext = decrypt(artifact.sealed, artifact.iv, key);
    const program = deserialiseEngine(plaintext);
    if (stableStringify(program.identity) !== stableStringify(artifact.identity)) throw new Error();
    return freezeData(program);
  } catch { throw new Error("Unable to open engine"); }
  finally { key?.fill(0); plaintext?.fill(0); }
}
