import { createHash, verify, type KeyObject } from "node:crypto";
import { z } from "zod";
import { stableStringify } from "@counterfact-labs/analysis-core/llm/stable-json";
import { engineIdentity, engineKeyPolicy, samePin, type EnginePin } from "../../contract/engine";
export { ENGINE_ABI, ENGINE_SPAWNER_CONTRACT, engineIdentity } from "../../contract/engine";
export type { EngineIdentity } from "../../contract/engine";
import type { ReleaseSigner } from "./signature";

export const ENGINE_IMPORTS = ["node:crypto", "node:path"] as const;
export const ENGINE_EXPORTS = ["createEngineSession", "prepareRelayAnalysis", "runEngineAnalysis"] as const;
const engineProgram = z.strictObject({ identity: engineIdentity, program: z.string().min(1),
  imports: z.array(z.enum(ENGINE_IMPORTS)).refine(paths => paths.every((path, i) => i === 0 || paths[i - 1] < path)),
});
export type EngineProgram = z.infer<typeof engineProgram>;

/** This format is separate from signed instruction data and is pinned by the image, never a bundle update. */
export const sealedEngine = z.strictObject({ kind: z.literal("counterfact-engine-v1"), identity: engineIdentity, keyPolicy: engineKeyPolicy,
  sealed: z.string().min(1), iv: z.string().min(1), wrappedKey: z.string().min(1), signature: z.string().min(1),
});
export type SealedEngine = z.infer<typeof sealedEngine>;
type UnsignedEngine = Omit<SealedEngine, "signature">;

export function engineHash(bytes: string | Uint8Array): string { return createHash("sha256").update(bytes).digest("hex"); }

export function validateEngineProgram(value: unknown): EngineProgram {
  try {
    const program = engineProgram.parse(value);
    if (engineHash(program.program) !== program.identity.programSha256) throw new Error();
    return program;
  } catch { throw new Error("Invalid engine program"); }
}

function signingBytes(value: UnsignedEngine): Buffer {
  // A distinct signature domain prevents an instruction signature from authorizing executable code.
  return createHash("sha256").update("counterfact sealed engine v1\n").update(stableStringify(value)).digest();
}

export function verifyEngineArtifact(value: SealedEngine, key: KeyObject): void {
  const { signature, ...unsigned } = sealedEngine.parse(value);
  const bytes = Buffer.from(signature, "base64");
  if (key.asymmetricKeyType !== "ed25519" || bytes.toString("base64") !== signature || !verify(null, signingBytes(unsigned), key, bytes)) {
    throw new Error("Invalid engine signature");
  }
}

export async function signEngineArtifact(value: UnsignedEngine, signer: ReleaseSigner): Promise<SealedEngine> {
  const unsigned = sealedEngine.omit({ signature: true }).parse(value);
  const signed = { ...unsigned, signature: (await signer.sign(signingBytes(unsigned))).toString("base64") };
  verifyEngineArtifact(signed, signer.publicKey);
  return signed;
}

/** Hash the complete signed artifact so startup can require the exact ciphertext used in both image builds. */
export function engineArtifactSha256(value: SealedEngine): string {
  return engineHash(stableStringify(sealedEngine.parse(value)));
}

/** Startup, publication and the launcher consume the same complete public pin. */
export function pinEngineArtifact(value: SealedEngine): EnginePin {
  const artifact = sealedEngine.parse(value);
  return { ...artifact.identity, artifactSha256: engineArtifactSha256(artifact), keyPolicy: artifact.keyPolicy };
}

export function deserialiseEngine(bytes: Uint8Array): EngineProgram {
  try { return validateEngineProgram(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))); }
  catch { throw new Error("Invalid engine program"); }
}

export function serialiseEngine(program: EngineProgram): Buffer {
  return Buffer.from(stableStringify(validateEngineProgram(program)), "utf8");
}

/** Every loader and image stage uses this check before releasing a key or accepting ciphertext. */
export function verifyPinnedEngineArtifact(value: unknown, key: KeyObject, expected: EnginePin): SealedEngine {
  try {
    const artifact = sealedEngine.parse(value);
    verifyEngineArtifact(artifact, key);
    if (!samePin(pinEngineArtifact(artifact), expected)) throw new Error();
    return artifact;
  } catch { throw new Error("Engine artifact differs"); }
}
