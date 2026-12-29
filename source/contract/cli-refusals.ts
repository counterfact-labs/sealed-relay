import { FOLDER_TOO_LARGE_MESSAGE } from "@counterfact-labs/analysis-core/errors";
import { countForm } from "@counterfact-labs/analysis-core/wording";
import { cliApiMessages } from "./cli-api-messages.js";
import { emailSignInMessages } from "./email-sign-in-messages.js";
import { ANALYSIS_TOO_LARGE_MESSAGE, INVALID_SELECTION_MESSAGE } from "./scope-choice.js";
import { runningAsPlugin } from "./plugin-runtime.js";
import { secretFindingDetails, type SecretFileFindings } from "@counterfact-labs/analysis-core/conventions/content-secrets";
import { ProjectKeyMigrationError } from "../adapters/settings.js";

export const START_FAILURE_MESSAGE = "This couldn't start. Try again.";

/** Only admitted refusal paths reach this formatter; matched credential text is never supplied. */
export function credentialPromptRefusalMessage(skippedPrompts: readonly string[]): string {
  const paths = [...new Set(skippedPrompts)].sort();
  const cause = countForm(paths.length, "it appears to contain a credential", "they appear to contain credentials");
  const credential = countForm(paths.length, "credential");
  return `Counterfact skipped ${paths.join(", ")} because ${cause}, so no agent prompt was left to analyze. Remove the ${credential} and try again.`;
}

/** Internal diagnostics stay on the original error, outside public terminal and MCP messages. */
export function internalFailureMessage(error: unknown): string | undefined {
  if (error instanceof ProjectKeyMigrationError) return error.message;
  return error instanceof Error && "code" in error && error.code === "missing_captured_read_limits" ? START_FAILURE_MESSAGE : undefined;
}

export const RESERVATION_EXPIRED_MESSAGE = "The analysis took too long to finish. Start a new analysis.";

export const FINISH_FAILURE_MESSAGE = "The analysis couldn't finish. Try again.";
export const OUTPUT_PATH_MESSAGE = "Counterfact couldn't safely write results in the output folder. Check its permissions and remove any links in that folder, then try again.";
export const LOCAL_REPORT_WRITE_MESSAGE = "The local report couldn't be written.";
export const COMPLETION_STORAGE_MESSAGE = "Counterfact couldn't save the recovery record on this computer. Check the output folder's permissions and available disk space.";
export const INVALID_CONSOLE_REQUEST_MESSAGE = "Counterfact couldn't read this request. Update Counterfact, then try again.";
export const PLANNING_FAILURE_MESSAGE = "Counterfact couldn't prepare the skipped files for analysis. Try again.";

export function repeatAnalysisMessage(retryAt: number, url?: string, charged = false): string {
  const time = new Date(Math.ceil(retryAt / 60_000) * 60_000).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  if (charged && !url) return `This folder's last analysis ended without saved results. You can run it again after ${time}. ${retryChargeWarning}`;
  return `This folder was analyzed a few minutes ago. You can run it again after ${time}.${url ? ` Earlier results: ${url}` : ""}`;
}

type RelayCharge = "charged" | "free_used" | "not_charged" | "unknown";
const retryChargeWarning = "Running the analysis again may use another run.";
const safeRetryMessage = "It is safe to run the analysis again.";
const relayChargeMessages = {
  charged: "This analysis used 1 run.", free_used: "This analysis used 1 run.", not_charged: "This analysis didn't use a run.",
  unknown: "Counterfact couldn't confirm whether this analysis used a run.",
} as const;

/** Settlement owns retry certainty; a zero-price charge still consumed a free analysis. */
export function relayChargeStatus(status: { settlement?: string; priceMicro?: number | null } | undefined, noReservation: boolean): RelayCharge {
  return status?.settlement === "charged" ? status.priceMicro === 0 ? "free_used" : "charged"
    : status?.settlement === "released" || status?.settlement === "unheld" || noReservation ? "not_charged" : "unknown";
}

export function relayClosedMessage(charge: RelayCharge): string {
  return `The connection to Counterfact closed before the analysis finished. ${relayChargeMessages[charge]} ${charge === "not_charged" ? safeRetryMessage : retryChargeWarning}`;
}

function chargeWarning(message: string, charge: RelayCharge): string {
  return charge === "not_charged" ? message : `${message} ${relayChargeMessages[charge]} ${retryChargeWarning}`;
}

export const REPORT_HOME_IN_REPOSITORY_MESSAGE = "Counterfact can't store reports outside this repository because it contains your home folder. Run the analysis from a copy of the repository outside your home folder.";
export const REPORT_OUTPUT_IN_REPOSITORY_MESSAGE = "Counterfact can't save reports inside the analyzed repository. Use --output with a directory outside the repository.";
export const relayFailureMessages: Readonly<Partial<Record<FailureReason, string>>> = {
  model_declined: "The model declined to analyze this agent's content, so the analysis stopped. Trying again will give the same result.",
  relay_frame_too_large: "Part of this agent was too large to send in one request, so the analysis stopped. This analysis didn't use a run. Try again, or choose a smaller folder.",
  model_answer_invalid: "The model's answer couldn't be read, so the analysis stopped. This analysis didn't use a run. Try again.",
  relay_protocol_invalid: "Counterfact's server sent an answer this version can't read. Update Counterfact, then try again.",
};

export const analysisFailureMessages: Readonly<Partial<Record<FailureReason, string>>> = {
  ...relayFailureMessages,
  relay_unreachable: "Counterfact could not connect to its analysis service or lost the connection. Check your internet connection, then try the analysis again.",
  relay_local_closed: "Counterfact closed this analysis connection on this computer before the analysis finished. Try the analysis again.",
  console_unavailable: "Counterfact's analysis service is unavailable. Try again later.",
  reservation: "Counterfact could not confirm permission to analyze these files. Start a new analysis.",
  leak_refused: "Counterfact stopped this analysis because its response failed a safety check.",
  cancelled: "The analysis was cancelled.",
} as const;

/** Terminal runs, MCP and unpaid planning use the same cause and settlement wording. */
export function relayFailureMessage(reason: unknown, charge: RelayCharge, noReservation = false): string | undefined {
  if (reason === "relay_closed") return relayClosedMessage(charge);
  if (typeof reason !== "string" || !Object.hasOwn(analysisFailureMessages, reason)) return undefined;
  const message = analysisFailureMessages[reason as keyof typeof analysisFailureMessages];
  if (message === undefined) return undefined;
  if (reason === "relay_frame_too_large" || reason === "model_answer_invalid") return noReservation || charge === "not_charged" ? message : FINISH_FAILURE_MESSAGE;
  // Protocol guidance makes no charge claim and applies to every settlement.
  if (reason === "relay_protocol_invalid") return message;
  if (charge !== "not_charged") return chargeWarning(message, charge);
  return reason === "leak_refused" || reason === "cancelled" ? `${message} ${safeRetryMessage}` : message;
}

export const NOT_ALLOWED_MESSAGE = "Your account can't run analyses. Ask Counterfact for access.";
export const SIGN_IN_EXPIRED_MESSAGE = "Your sign-in has expired. Run counterfact-labs login, then try again.";
export const FOLDER_BUSY_MESSAGE = "Another analysis is running on this folder. Try again when it finishes.";
export const CHECK_CONFLICT_MESSAGE = "Saved results from an earlier run don't match this analysis. Start a new analysis.";
export const UNSAVED_RESULTS_MESSAGE = "The analysis ended before its results were saved. Start a new analysis.";
export const RETAINED_RESULTS_MESSAGE = "Your results are kept on this computer.";
export const PENDING_RESULTS_MESSAGE = `${RETAINED_RESULTS_MESSAGE} Run the same command on the same folder again to save them.`;
const lateResendResultsMessage = "Your results are kept on this computer. Your next analysis in this folder tries to save them first, using 1 run if accepted.";

export function keptResultsMessage(kind: "pending" | "retained", lateResend = false, settlement?: string): string {
  if (lateResend && settlement === "charged") return PENDING_RESULTS_MESSAGE;
  if (lateResend && settlement === "released") return lateResendResultsMessage;
  return kind === "pending" ? PENDING_RESULTS_MESSAGE : RETAINED_RESULTS_MESSAGE;
}

export const RESULTS_TOO_LARGE_MESSAGE = "The results were too large to save. Try again.";
export { COMMITTED_FILES_MESSAGE } from "@counterfact-labs/analysis-core/contracts/file-refusal";
const unsupportedCliVersion = "This version of Counterfact can't run analyses. Update it: npm install -g @counterfact-labs/cli@latest.";
const updatePlugin = "Update the Counterfact plugin: run `claude plugin update counterfact@counterfact-labs`, then restart Claude Code. If analyses are still refused, restart Claude Code once more.";
const unsupportedPluginVersion = `This version of Counterfact can't run analyses. ${updatePlugin}`;
const plugin = runningAsPlugin();
const unsupportedVersion = plugin ? unsupportedPluginVersion : unsupportedCliVersion;
const updateCli = plugin ? updatePlugin : "Update Counterfact: run npm install -g @counterfact-labs/cli@latest.\n\n"
  + "Claude Code plugin users: run claude plugin update counterfact@counterfact-labs, then restart Claude Code. "
  + "/reload-plugins does not restart the running Counterfact server.";
// The console separates over-limit costs from version or route mismatches, so each code gets its own recovery guidance.
const localReadFailure = "Counterfact couldn't read the selected file or folder. Check that it exists and is readable, then try again.";

// When the refusal can list the files, it says how to clear them instead of pointing to the preview (CI-34).
// Only an analysis that reads committed files needs a commit before it sees the change.
const secretScanFilesMessage = (committed: boolean) => "The secret scan found credentials in the files below. Analysis will stop before sending anything. This analysis didn't use a run. "
  + `The scan covers every file the analysis may read, not only the agent's files. Remove each credential, or replace it with a placeholder${committed ? ", and commit the change" : ""}. Then run the analysis again.`;

export const localRefusals = {
  secret_scan_refused: "The secret scan found credentials. Analysis will stop before sending anything. This analysis didn't use a run. Run counterfact-labs analyze --preview to see the file paths and secret kinds.",
  preview_unreadable: "The saved file preview can't be read. Run the file preview again.",
  preview_outdated: "Run the file preview again before this analysis. The saved results add an input missing from the earlier preview.",
  max_dollars_exceeded: "This analysis costs more than the limit you set, so it didn't start. This analysis didn't use a run.",
  outside_project: INVALID_SELECTION_MESSAGE,
  launch_folder_unavailable: "Counterfact couldn't read the launch folder. Check that it exists and is readable, then try again.",
  folder_unavailable: localReadFailure,
  local_read_failed: localReadFailure,
  local_git_failed: "Counterfact couldn't read this folder's Git information. Check that Git works in this folder, then try again.",
  repeat_too_soon: "This folder was analyzed a few minutes ago. Wait 10 minutes after it finished, then try again.",
} as const;

/** Both console clients use the same public messages for server refusals. */
export const cliRefusals = {
  folder_too_large: FOLDER_TOO_LARGE_MESSAGE,
  low_balance: START_FAILURE_MESSAGE,
  local_checks_paused: "Analyses are paused right now. Try again later.",
  cli_update_required: updateCli,
  cli_version_too_old: updateCli,
  release_unavailable: unsupportedVersion,
  plan_over_limit: ANALYSIS_TOO_LARGE_MESSAGE,
  invalid_plan: unsupportedVersion,
  invalid_body: INVALID_CONSOLE_REQUEST_MESSAGE,
  ci_remote_required: "Counterfact checks in CI need a Git remote named origin. Run the check in a clone of the repository.",
  body_too_large: "This request is too large. The limit is 2 MB.",
  free_cap_reached: "Counterfact can't start new analyses today. Try again tomorrow; this didn't use a run.",
  runs_exhausted: "This account has used all its Counterfact runs for this period.",
  daily_run_limit: "This account has used today's Counterfact run.",
  beta_daily_limit: "This account has used today's Counterfact run.",
  beta_capacity_used: "Counterfact can't start new analyses today. Try again tomorrow; this didn't use a run.",
  run_capacity_used: "Counterfact can't start new analyses today. Try again tomorrow; this didn't use a run.",
  org_spend_limit: "The account spending limit was reached. Ask Counterfact to raise it.",
  not_reserved: "Start a new analysis.",
  reservation_expired: "Start a new analysis.",
  stale_quote: START_FAILURE_MESSAGE,
} as const;

export function refusalExitCode(code?: string): number { return code === "low_balance" ? 2 : code === "rate_limited" ? 3 : 1; }

const serviceFailures: ReadonlySet<string> = new Set([
  "unavailable", "unreachable", "console_unavailable", "console_unreachable", "rate_limited",
  "relay_unreachable", "relay_closed", "relay_local_closed", "relay_protocol_invalid", "model_answer_invalid",
  "invalid_response", "beta_capacity_used", "run_capacity_used", "local_checks_paused",
  "results_not_saved", "results_pending", "results_kept", "results_discarded",
]);

/** The public command boundary separates retryable service failures from caller mistakes. */
export function commandExitCode(failure: { code?: string; reason?: string; status?: number }): number {
  if (isOutOfRuns(failure.code) || isOutOfRuns(failure.reason)) return 4;
  if (failure.code === "too_many_attempts") return 1;
  if (failure.status === 429 || failure.status !== undefined && failure.status >= 500
    || serviceFailures.has(failure.code ?? "") || serviceFailures.has(failure.reason ?? "")) return 3;
  return refusalExitCode(failure.code ?? failure.reason);
}

const outOfRunsCodes: ReadonlySet<string> = new Set(["runs_exhausted", "daily_run_limit", "beta_daily_limit"]);

export function isOutOfRuns(code?: string): boolean { return outOfRunsCodes.has(code ?? ""); }

type RunRefusal = { code?: string; message?: string; serverMessage?: unknown; resetsAt?: unknown; planUrl?: unknown };

/** Transport keeps raw fields; public projections share the reset, plan and fallback decisions here. */
export function outOfRunsDetails(failure: RunRefusal, source: "server" | "command" = "command"):
  { message: string; resetsAt: string | null; planUrl: string | null } | undefined {
  if (!isOutOfRuns(failure.code)) return undefined;
  const timestamp = typeof failure.resetsAt === "string" ? Date.parse(failure.resetsAt) : NaN;
  const resetsAt = Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
  let planUrl: string | null = null;
  try { if (typeof failure.planUrl === "string" && new URL(failure.planUrl).protocol === "https:") planUrl = failure.planUrl; }
  catch { /* Missing or invalid plan links have no public fallback. */ }
  // Older beta responses never supplied public prose; their established wording stays local.
  const supplied = source === "server" && failure.code !== "beta_daily_limit" ? failure.serverMessage : failure.message;
  const fallback = cliRefusals[failure.code as "runs_exhausted" | "daily_run_limit" | "beta_daily_limit"];
  const resetText = resetsAt && failure.code !== "beta_daily_limit"
    ? ` Runs are available again on ${new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", month: "long", day: "numeric" }).format(new Date(resetsAt))} at ${new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" }).format(new Date(resetsAt))} Pacific.` : "";
  return { message: typeof supplied === "string" && supplied.trim() ? supplied : fallback + resetText, resetsAt, planUrl };
}

/** Both installed and direct relay commands put the validated plan link on its own line. */
export function outOfRunsMessage(failure: RunRefusal & { message: string }): string {
  const details = outOfRunsDetails(failure);
  return details ? details.message + (details.planUrl ? `\nPlan page: ${details.planUrl}` : "") : failure.message;
}

/** Only run refusals carry public server wording; other diagnostics stay private. */
export function cliRefusalMessage(code: keyof typeof cliRefusals, details?: { dailyLimit?: unknown; error?: unknown; resetsAt?: unknown; planUrl?: unknown }): string {
  return outOfRunsDetails({ code, serverMessage: details?.error, resetsAt: details?.resetsAt, planUrl: details?.planUrl }, "server")?.message ?? cliRefusals[code];
}

export class CliRefusalError extends Error {
  constructor(readonly code: keyof typeof cliRefusals | keyof typeof localRefusals, details?: { retryAt?: number; url?: string; charged?: boolean; dailyLimit?: unknown; secretFiles?: readonly SecretFileFindings[]; committed?: boolean }) {
    super(code === "repeat_too_soon" && details?.retryAt !== undefined ? repeatAnalysisMessage(details.retryAt, details.url, details.charged) : Object.hasOwn(localRefusals, code) ? localRefusals[code as keyof typeof localRefusals] : cliRefusalMessage(code as keyof typeof cliRefusals, details));
    if (code === "secret_scan_refused" && details?.secretFiles?.length) this.message = `${secretScanFilesMessage(details.committed === true)}\n${secretFindingDetails(details.secretFiles)}`;
  }
}

/** Keep the refusal owner's known outcome when a public boundary handles the error. */
export class FormattedAnalysisError extends Error {
  readonly reason: FailureReason;
  constructor(failure: { message: string; reason: FailureReason }) {
    super(failure.message);
    this.reason = failure.reason;
  }
}

const otherReasons = {
  unavailable: "console_unavailable",
  model_declined: "model_declined",
  invalid_configuration: "invalid_configuration",
  invalid_request: "invalid_request",
  unauthorized: "unauthorized",
  not_allowed: "not_allowed",
  not_found: "not_found",
  rate_limited: "rate_limited",
  reservation_closed: "reservation_closed",
  reservation_closing: "reservation_closing",
  delivery_incomplete: "delivery_incomplete",
  check_conflict: "check_conflict",
  project_identity_required: "project_identity_required",
  project_identity_not_eligible: "project_identity_not_eligible",
  project_identity_claimed: "project_identity_claimed",
  invalid_email: "invalid_email",
  wrong_code: "wrong_code",
  expired: "expired",
  too_many_attempts: "too_many_attempts",
  email_unavailable: "email_unavailable",
  request_failed: "request_failed",
  bad_request: "relay_protocol_invalid",
  reservation: "reservation",
  leak_refused: "leak_refused",
  cancelled: "cancelled",
} as const;
const messageReasons = {
  [unsupportedCliVersion]: "release_unavailable",
  [unsupportedPluginVersion]: "release_unavailable",
  [cliApiMessages.invalid_response]: "invalid_response",
  [emailSignInMessages.browser_sign_in_pending]: "browser_sign_in_pending",
  [emailSignInMessages.cancelled]: "cancelled",
} as const;
const reasonValues = [
  ...Object.keys(cliRefusals) as (keyof typeof cliRefusals)[],
  ...Object.keys(localRefusals) as (keyof typeof localRefusals)[],
  ...Object.values(otherReasons), ...Object.values(messageReasons),
  "console_unreachable", "invalid_console_url", "relay_unreachable", "relay_closed", "relay_local_closed", "results_not_saved",
  "results_saved_report_failed", "results_pending", "results_discarded", "results_kept",
  "folder_busy", "completion_settings_mismatch",
  "no_agent", "choose_agent", "choose_scope",
  "relay_frame_too_large", "model_answer_invalid", "relay_protocol_invalid",
] as const;
export const FAILURE_REASONS = [...new Set(reasonValues)];
export type FailureReason = typeof reasonValues[number];
const ownedReasons: ReadonlySet<string> = new Set(reasonValues);
const readErrorCodes = new Set(["ENOENT", "EACCES", "EPERM", "ENOTDIR", "EISDIR", "ELOOP", "EMFILE", "ENFILE", "EIO", "ESTALE", "EBADF", "EINVAL", "ENOMEM", "EAGAIN", "EBUSY"]);

/** Classify local failures without copying paths, command output or file contents into public errors. */
export function localFailure(error: unknown, operation?: "read"): { message: string; reason: "local_read_failed" | "local_git_failed" } | undefined {
  if (!(error instanceof Error)) return undefined;
  if ("reason" in error && error.reason === "local_git_failed") return { message: localRefusals.local_git_failed, reason: "local_git_failed" };
  // The reader boundary can also identify operations that failed after initial selection.
  if (operation !== "read" && (!("localOperation" in error) || error.localOperation !== "read")) return undefined;
  if ("reason" in error && error.reason === "local_read_failed") return { message: localRefusals.local_read_failed, reason: "local_read_failed" };
  const syscall = "syscall" in error ? error.syscall : undefined;
  const code = "code" in error ? error.code : undefined;
  if (typeof code === "string" && readErrorCodes.has(code) && typeof syscall === "string"
    && (/^(?:read|stat|lstat|scandir|opendir|realpath|readlink|access)$/.test(syscall)
      || syscall === "open")
    || "code" in error && error.code === "ERR_ACCESS_DENIED" && "permission" in error && error.permission === "FileSystemRead") {
    return { message: localRefusals.local_read_failed, reason: "local_read_failed" };
  }
  return undefined;
}

/** Planning and paid analyses translate the same fixed causes; reader diagnostics never escape. */
export function analysisFailureDetails(error: unknown, charge: RelayCharge, context: { cancelled?: boolean; reason?: unknown; noReservation?: boolean } = {}): { message: string; reason: FailureReason } | undefined {
  if (!(error instanceof Error) || error instanceof CliRefusalError) return undefined;
  const reason = failureReason(error);
  const interrupted = context.cancelled && (error === context.reason || reason === "relay_unreachable" || reason === "relay_closed" || reason === "relay_local_closed"
    || "localOperation" in error && error.localOperation === "read");
  if (interrupted || error.name === "AbortError") return { message: relayFailureMessage("cancelled", charge)!, reason: "cancelled" };
  const local = localFailure(error);
  if (local) return { ...local, message: chargeWarning(local.message, charge) };
  if ("localOperation" in error && error.localOperation === "read") {
    return { message: chargeWarning(FINISH_FAILURE_MESSAGE, charge), reason: "request_failed" };
  }
  if (reason === "folder_busy" || reason === "reservation_expired") {
    return { message: chargeWarning(reason === "folder_busy" ? FOLDER_BUSY_MESSAGE : RESERVATION_EXPIRED_MESSAGE, charge), reason };
  }
  const message = relayFailureMessage(reason, charge, context.noReservation);
  return message ? { message, reason } : undefined;
}

/** Only fixed reasons may cross the MCP boundary; diagnostics can contain customer data. */
export function failureReason(error: unknown): FailureReason {
  if (!(error instanceof Error)) return "request_failed";
  if (error instanceof CliRefusalError) return error.code;
  const local = localFailure(error);
  if (local) return local.reason;
  if ("reason" in error && typeof error.reason === "string" && ownedReasons.has(error.reason)) return error.reason as FailureReason;
  const code = "code" in error ? error.code : undefined;
  if (typeof code === "string") {
    if (Object.hasOwn(cliRefusals, code)) return code as keyof typeof cliRefusals;
    if (Object.hasOwn(otherReasons, code)) return otherReasons[code as keyof typeof otherReasons];
    return "request_failed";
  }
  return Object.hasOwn(messageReasons, error.message) ? messageReasons[error.message as keyof typeof messageReasons] : "request_failed";
}

/** Existing consoles accept failure reasons but have not negotiated the new decline category. */
export function consoleFailureReason(error: unknown): FailureReason {
  const reason = failureReason(error);
  return reason === "model_declined" ? "console_unavailable" : reason;
}
