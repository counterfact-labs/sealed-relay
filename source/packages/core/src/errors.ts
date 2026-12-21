import { ModelDeclinedError } from "./contracts/model-errors";

export const FOLDER_TOO_LARGE_MESSAGE = "This folder has more than one analysis can read. Choose a smaller folder, such as one agent's folder.";

export { RelayFrameSizeError } from "./contracts/model-errors";

// Optional steps may recover from provider errors, but must preserve explicit spending stops.
export class JobError extends Error {
  readonly retryable: boolean;
  constructor(readonly code: string, message: string, options?: { retryable: boolean }) {
    super(message);
    this.name = "JobError";
    this.retryable = options?.retryable ?? false;
  }
}

export function throwIfOrgSpendReached(error: unknown): void {
  if (error instanceof ModelDeclinedError) throw error;
  if (error instanceof JobError && ["model_declined", "org_spend_limit", "lease_lost", "cancelled", "canceled", "replay_miss"].includes(error.code)) throw error;
  if (error instanceof Error && error.name === "AbortError") throw error;
  if (error && typeof error === "object" && "kind" in error && ["spending_stop", "lease_lost", "cancelled"].includes(String(error.kind))) throw error;
}
