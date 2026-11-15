import type { FileSafetyRefusal } from "./file-safety";
import { secretFileWarning } from "./file-safety";
import { contentSecretWarning } from "../conventions/content-secrets";

export type ReadRefusal = FileSafetyRefusal | "secret-content" | "hidden" | "wrong-type" | "too-large" | "empty";
export type Admission = { admitted: true } | { admitted: false; reason: ReadRefusal };
/** Read adapters preserve the refusal code without copying source text into an error. */
export class FileReadRefusal extends Error {
  constructor(readonly reason: ReadRefusal, path: string) {
    super(reason === "secret" ? secretFileWarning(path) : reason === "secret-content" ? contentSecretWarning(path) : `File was not read: ${reason}.`);
  }
}
