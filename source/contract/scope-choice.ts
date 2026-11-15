import { z } from "zod";
import { countForm } from "@counterfact-labs/analysis-core/wording";
import { ANALYSIS_SELECTION_LIMITS, provenScopeChoiceSchema, type ProvenScopeChoice } from "@counterfact-labs/analysis-core/contracts/analysis-selection";
import { refusedImportSchema } from "@counterfact-labs/analysis-core/contracts/module-resolution";
import { selectionPathSchema, snapshotIdSchema } from "@counterfact-labs/analysis-core/contracts/selection-paths";
import { FileReadRefusal } from "@counterfact-labs/analysis-core/contracts/file-refusal";
import { sentFileSchema } from "./sent-files";
export { analysisScopeSchema } from "@counterfact-labs/analysis-core/contracts/analysis-selection";
export type { AnalysisScope } from "@counterfact-labs/analysis-core/contracts/analysis-selection";

// Coverage wording stays here so the CLI and MCP cannot make different promises about coverage.
export const CHOOSE_SCOPE_MESSAGE = "This analysis is too large to run at once. Choose what Counterfact should read.";
export const MULTI_ENTRY_CHOOSE_SCOPE_MESSAGE = "These agent files are too many or too large for one analysis. Choose what Counterfact should read.";
export const ENTRY_ONLY_LABEL = "Only the selected file";
export const ENTRY_ONLY_DESCRIPTION = "Read {entry}. Leave its imports out of this analysis.";
export const SELECTED_IMPORTS_LABEL = "The selected file and some imports";
export const SELECTED_IMPORTS_DESCRIPTION = "Read {entry} and the imports listed below. Leave the other imports out of this analysis.";
export const ENTRY_IMPORTS_LABEL = "One agent file and its imports";
export const ENTRY_IMPORTS_DESCRIPTION = "Read {entry} and its project imports inside the launch folder.";
export const ENTRY_GROUP_LABEL = "Several agent files and their imports";
export const ENTRY_GROUP_DESCRIPTION = "Read the agent files and their project imports listed below. Leave the other selected files out of this analysis.";
export const SINGLE_FILE_TOO_LARGE_MESSAGE = "This file is too large to analyze on its own. Choose another agent file or split this file into smaller files.";
export const INVALID_SELECTION_MESSAGE = "Choose an agent file or folder inside the launch folder.";
export const ANALYSIS_TOO_LARGE_MESSAGE = "This analysis is too large to run at once. Choose one agent file or a smaller folder, such as one agent's folder.";
/** Recovery may offer a file only when this run accepts file selections. */
export function selectionRefusalMessage(message: string, fileMode: boolean): string {
  if (!fileMode && message === INVALID_SELECTION_MESSAGE) return "Choose a folder inside this project, or start Claude Code or Codex in the folder you want to analyze.";
  if (!fileMode && message === ANALYSIS_TOO_LARGE_MESSAGE) return "This analysis is too large to run at once. Choose a smaller folder, such as one agent's folder.";
  return message;
}
export const INVALID_SCOPE_MESSAGE = "This scope could not be used. Choose one of the returned scopes and try again.";
export const STALE_SCOPE_MESSAGE = "The selected files changed. Run the analysis again to get updated scope choices.";
export const SCOPE_PROPOSAL_CONFLICT_MESSAGE = "The selected scope and proposed files do not match. Keep the selected file and only its listed imports.";
export const SELECTION_REFUSAL_MESSAGES: readonly string[] = Object.freeze([
  INVALID_SELECTION_MESSAGE, INVALID_SCOPE_MESSAGE, STALE_SCOPE_MESSAGE, SCOPE_PROPOSAL_CONFLICT_MESSAGE,
  SINGLE_FILE_TOO_LARGE_MESSAGE,
]);
export function isSelectionRefusal(error: unknown, fileMode: boolean): error is Error {
  return error instanceof Error && (SELECTION_REFUSAL_MESSAGES.includes(error.message)
    || fileMode && error instanceof FileReadRefusal);
}
export const INCLUDED_FILES_CAPTION = "Included files:";
export const OMITTED_IMPORTS_CAPTION = "Imports left out:";
export const OMITTED_FILES_CAPTION = "Files left out:";
export const SCOPE_CHOICE_INSTRUCTION = "Choose a scope, then run the analysis again with that scope.";
export const INCOMPLETE_IMPORTS_MESSAGE = "Some imports could not be resolved. This analysis covers only the files listed below.";
export const IMPORT_DISCOVERY_LIMIT_MESSAGE = "Counterfact reached the import discovery limit. The list of imports is incomplete.";
export const SELECTED_FILES_PROGRESS = "Reading the selected files and running analysis.\n";
export const SELECTED_PATH_FAILURE = "Analysis could not finish. Check the selected path, provider key and connection.";
export function progressLine(selection: { kind: "file" | "folder" } | undefined, surface: "source" | "terminal" = "source"): string {
  return selection?.kind === "file" ? SELECTED_FILES_PROGRESS
    : surface === "terminal" ? "Analyzing the agent…" : "Reading the folder and running analysis.\n";
}
export function failureLine(selection?: { kind: "file" | "folder" }): string {
  return selection?.kind === "file" ? SELECTED_PATH_FAILURE : "Analysis could not finish. Check the folder, provider key and connection.";
}
export function selectionCoverageDescription(entry: string, count: number): string {
  return `This analysis covers ${entry} and ${count} selected ${countForm(count, "import")}. Other imports were left out.`;
}
export const SCOPE_RETRY_TEMPLATE = "Run again: {command}";
export const FILE_SCOPE_PUBLIC_USAGE = "Usage: counterfact-labs analyze [path] [--proposal <json-file>] [--scope <json-file>]\n       counterfact-labs finding <id>\n       counterfact-labs balance | login | logout | mcp\n";
export const FILE_SCOPE_SOURCE_USAGE = "Usage: npx tsx cli/check.ts <path> [--output <directory>] [--scope <json-file>]\n";

export function scopeChoiceWording(choice: ProvenScopeChoice, fits: boolean | "unknown") {
  const group = (choice.scope.entries ?? []).filter(entry => choice.includes.includes(entry)).length > 1;
  const entryOnly = choice.scope.imports === "none" || Array.isArray(choice.scope.imports) && choice.scope.imports.length === 0;
  const fullImports = choice.scope.imports === "all" || choice.coverage === "entry-imports";
  return {
    label: group ? ENTRY_GROUP_LABEL : entryOnly ? ENTRY_ONLY_LABEL : fullImports ? ENTRY_IMPORTS_LABEL : SELECTED_IMPORTS_LABEL,
    description: entryOnly && fits === false ? SINGLE_FILE_TOO_LARGE_MESSAGE
      : (group ? ENTRY_GROUP_DESCRIPTION : entryOnly ? ENTRY_ONLY_DESCRIPTION : fullImports ? ENTRY_IMPORTS_DESCRIPTION : SELECTED_IMPORTS_DESCRIPTION)
        .replace("{entry}", () => choice.scope.entry),
  } as const;
}

export const scopeChoiceSchema = provenScopeChoiceSchema.safeExtend({
  label: z.enum([ENTRY_ONLY_LABEL, SELECTED_IMPORTS_LABEL, ENTRY_IMPORTS_LABEL, ENTRY_GROUP_LABEL]),
  description: z.string().min(1).max(8192),
  // Local measurement can prove a group fits; ordinary run admission checks it again.
  fits: z.union([z.boolean(), z.literal("unknown")]),
}).refine(choice => {
  const { label, description } = scopeChoiceWording(choice, choice.fits);
  return choice.label === label && choice.description === description;
});

export const chooseScopeResultSchema = z.strictObject({
  kind: z.literal("choose_scope"), text: z.enum([CHOOSE_SCOPE_MESSAGE, MULTI_ENTRY_CHOOSE_SCOPE_MESSAGE]), snapshot: snapshotIdSchema,
  entry: selectionPathSchema.nullable(), coverageComplete: z.boolean(),
  frontierCount: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  choices: z.array(scopeChoiceSchema).min(1).max(ANALYSIS_SELECTION_LIMITS.choices),
  imports: z.array(z.strictObject({ path: selectionPathSchema, role: z.literal("imported-helper"),
    importedBy: z.array(selectionPathSchema).min(1).max(ANALYSIS_SELECTION_LIMITS.files)
      .refine(paths => new Set(paths).size === paths.length) })).max(ANALYSIS_SELECTION_LIMITS.files),
  refusedEdges: z.array(refusedImportSchema).max(ANALYSIS_SELECTION_LIMITS.edges),
}).refine(value => (!value.coverageComplete || value.frontierCount === 0 && value.refusedEdges.every(edge => edge.reason === "external"))
  && new Set(value.choices.map(choice => choice.id)).size === value.choices.length
  && new Set(value.imports.map(file => file.path)).size === value.imports.length
  && value.choices.every(choice => choice.scope.snapshot === value.snapshot && (value.entry === null || choice.scope.entry === value.entry
    && (choice.scope.imports !== "all" || choice.omitted.length === 0))));

export type ScopeChoice = z.infer<typeof scopeChoiceSchema>;
export type ChooseScopeResult = z.infer<typeof chooseScopeResultSchema>;

export const chooseScopeMcpResultSchema = z.strictObject({
  content: z.tuple([z.strictObject({ type: z.literal("text"), text: z.string()
    .refine(text => [CHOOSE_SCOPE_MESSAGE, MULTI_ENTRY_CHOOSE_SCOPE_MESSAGE].some(message => text.startsWith(message))) })]),
  isError: z.literal(false), structuredContent: chooseScopeResultSchema.safeExtend({ exitCode: z.literal(0), files: z.array(sentFileSchema).optional() }),
});
export type ChooseScopeMcpResult = z.infer<typeof chooseScopeMcpResultSchema>;
export const SCOPE_CHOICE_EXIT_CODE = 3;
