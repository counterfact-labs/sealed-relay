import type { FileSafetyRefusal } from "./file-safety";
import { secretFileWarning } from "./file-safety";
import { contentSecretWarning, secretFindingDetails, type SecretFinding } from "../conventions/content-secrets";

export const COMMITTED_FILES_MESSAGE = "Counterfact could not read the committed version of these files. Commit the files you want analyzed, then try again.";

export type ReadRefusal = FileSafetyRefusal | "secret-content" | "hidden" | "wrong-type" | "too-large" | "empty";
export type Admission = { admitted: true } | { admitted: false; reason: ReadRefusal };
/** Read adapters preserve the refusal code without copying source text into an error. */
export class FileReadRefusal extends Error {
  constructor(readonly reason: ReadRefusal, path: string, findings: readonly SecretFinding[] = []) {
    super(reason === "secret" ? secretFileWarning(path) : reason === "secret-content" ? contentSecretWarning(path) : `File was not read: ${reason}.`);
    if ((reason === "secret" || reason === "secret-content") && findings.length) this.message += `\n${secretFindingDetails([{ path, findings }])}`;
  }
}
