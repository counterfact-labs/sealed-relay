import { filterAnalysisSettings } from "./contracts/relay-analysis";

export type CoreSettings = Readonly<Record<string, string | undefined>>;
export type JobSettings = CoreSettings;

/** Zero restores compatibility scanning and omitted folder definition evidence. */
export function folderAgentOwnershipEnabled(settings: JobSettings): boolean {
  return settings.CF_FOLDER_AGENT_OWNERSHIP !== "0";
}

/** Zero restores the archived title-only finding requests and validation. */
export function mergedFindingWordingEnabled(settings: CoreSettings): boolean {
  return settings.CF_MERGED_FINDING_WORDING !== "0";
}

export function historyContextEnabled(settings: JobSettings): boolean {
  return settings.CF_HISTORY_CONTEXT !== "0";
}

/** Historical jobs keep their original ownership unless they saved the opt-in. */
export function repositoryProjectsEnabled(settings: JobSettings): boolean {
  return settings.CF_REPOSITORY_PROJECTS === "1";
}

export function fileScopeEnabled(settings: CoreSettings): boolean {
  return settings.CF_FILE_SCOPE === "1" && settings.CF_LOCAL_IMPORT_RESOLUTION !== "0";
}

export function multiEntryEnabled(settings: CoreSettings): boolean {
  return fileScopeEnabled(settings) && settings.CF_SCOPE_CHOICES !== "0" && settings.CF_MULTI_ENTRY !== "0";
}

/** Saved runs retain the old note requests and single attempt unless explicitly enabled. */
export function sourceNotesValidEnabled(settings: CoreSettings): boolean {
  return settings.CF_SOURCE_NOTES_VALID === "1";
}

/** An authenticated older bundle cannot serve the opt-in format. Keep all opt-out settings unchanged. */
export function sourceNotesValidSettings(settings: JobSettings, bundle: { answerFormats: readonly string[] }): JobSettings {
  return Object.freeze({ ...settings, ...(sourceNotesValidEnabled(settings) && !bundle.answerFormats.includes("sourceNotesValid")
    ? { CF_SOURCE_NOTES_VALID: "0" } : {}) });
}

/** Only a saved opt-in changes historical scan ordering. */
export function codeScanPriorityEnabled(settings: CoreSettings): boolean {
  return settings.CF_CODE_SCAN_PRIORITY === "1";
}

/** Reusing a prompt rule keeps suggested edits minimal; zero restores the earlier review. */
export function fixRuleReuseEnabled(settings: CoreSettings): boolean {
  return settings.CF_FIX_RULE_REUSE !== "0";
}

/** Capture compatibility only after the caller authenticates the signed bundle metadata. */
export function fixRuleReuseSettings(settings: JobSettings, bundle: { answerFormats: readonly string[] }): JobSettings {
  return Object.freeze({ ...settings, CF_FIX_RULE_REUSE: bundle.answerFormats.includes("checkFixReuse") && fixRuleReuseEnabled(settings) ? "1" : "0" });
}

export function resultSafetyCheckEnabled(settings: CoreSettings): boolean {
  return settings.CF_RESULT_SAFETY_CHECK === "1";
}

export function outsideLoadersEnabled(settings: JobSettings): boolean {
  return settings.CF_IMPORT_OUTSIDE_LOADERS === "1";
}

/** Prompt delivery proof is captured at scan startup, including an explicit rollback. */
export function codePromptSentEnabled(settings: JobSettings): boolean {
  return settings.CF_CODE_PROMPT_SENT !== "0";
}

// File mode is retained across console handoffs for CLI selection; hosted jobs do not offer part choices.
export function scopeChoicesEnabled(settings: JobSettings): boolean {
  return settings.CF_FILE_SCOPE === "1" && settings.CF_SCOPE_CHOICES === "1";
}

/** The client applies its saved choice policy after validating the engine's candidates. */
export function analysisPartsFallback(settings: JobSettings): "choose_parts" | "refused" {
  return scopeChoicesEnabled(settings) ? "choose_parts" : "refused";
}

export { raisedReadLimitsEnabled } from "./conventions/read-limits";

export function autoSplitEnabled(settings: JobSettings): boolean {
  return settings.CF_AUTO_SPLIT === "1";
}

export function crossFolderAgentsEnabled(settings: JobSettings): boolean {
  return settings.CF_CROSS_FOLDER_AGENTS === "1";
}

// Keep the recorded detector requests until the revised rules have benchmark evidence.
export function promptAgreementEnabled(settings: CoreSettings): boolean {
  return settings.CF_PROMPT_AGREE === "1";
}

/** Revised tool comparisons need fresh model evidence before becoming a default. */
export function toolBehaviorEnabled(settings: CoreSettings): boolean {
  return settings.CF_FINDING_TOOL_RECALL === "1";
}

/** New runs save these choices explicitly; missing values keep saved jobs unchanged. */
export function definitionPartsEnabled(settings: CoreSettings): boolean {
  return settings.CF_DEFINITION_PARTS === "1";
}

export function nameGroundingEnabled(settings: CoreSettings): boolean {
  return settings.CF_FINDING_NAME_GROUNDING === "1";
}

// Filtering is shared; only the product decides when to read its environment.
export function snapshotSettings(env: CoreSettings): CoreSettings {
  const { CF_FINDING_HEADLINES: _legacyHeadlines, ...current } = env;
  void _legacyHeadlines;
  return filterAnalysisSettings(current, "saved");
}

/** Default-on locally; callers use the validated startup snapshot. */
export function skippedFilesEnabled(settings: CoreSettings): boolean {
  return settings.CF_SKIPPED_FILES !== "0";
}

/** Folder parts are opt-in and need the scoped reader used by skipped-file follow-ups. */
export function folderPartsEnabled(settings: CoreSettings): boolean {
  return settings.CF_FOLDER_PARTS === "1" && skippedFilesEnabled(settings);
}

/** Saved folders retain quality and scan ordering choices, never file access or privacy policy. */
export function followupSettings(current: JobSettings, saved: JobSettings): JobSettings {
  // Model choices may travel as stage data instead of per-call settings.
  const quality = Object.fromEntries(Object.entries(filterAnalysisSettings(saved, "engine"))
    .filter(([name]) => /^(?:CF_FINDING_|CF_READING_|CF_RECALL_|CF_MULTI_PASS$|CF_SPLIT_CHECK$|CF_SOURCE_NOTES$|CF_SOURCE_NOTES_VALID$|CF_PARALLEL_|CF_PASS_CONCURRENCY$|CF_PROMPT_AGREE$|CF_FIX_RULE_REUSE$|CF_REPOSITORY_FILE_IDENTITY$)/.test(name)
      && name !== "CF_FINDING_AUDIENCE"));
  return Object.freeze({ ...current, ...quality, CF_CODE_SCAN_PRIORITY: saved.CF_CODE_SCAN_PRIORITY, CF_PART_FILES: undefined });
}

/** Proposals use the captured setting; loading them never imports discovery. */
export function importProposalEnabled(settings: JobSettings): boolean {
  return settings.CF_IMPORT_PROPOSAL !== "0";
}

/** Saved scopes and private plans use the same relative file names. */
export const validFileScopePath = (value: unknown): value is string => typeof value === "string" && value.length > 0 &&
  !/[\\\0\r\n]/.test(value) && !/^(?:\/|[a-zA-Z]:)/.test(value) && value.split("/").every(part => part !== "" && part !== "." && part !== "..");

/** Scope is a saved local choice; rollback ignores even invalid old scope text. */
export function fileScopeOf(settings: JobSettings): string[] | undefined {
  if (!skippedFilesEnabled(settings) || settings.CF_PART_FILES === undefined) return undefined;
  let value: unknown;
  try { value = JSON.parse(settings.CF_PART_FILES); } catch { throw new Error("bad_request"); }
  if (!Array.isArray(value) || !value.every(validFileScopePath)) throw new Error("bad_request");
  return [...new Set(value)];
}
