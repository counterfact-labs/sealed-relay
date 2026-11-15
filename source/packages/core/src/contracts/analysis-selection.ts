import { z } from "zod";
import { launchRootSchema, selectionPathSchema, snapshotIdSchema } from "./selection-paths";
import { isUnresolvedImport, refusedImportSchema, resolvedImportSchema } from "./module-resolution";

// These bound serialized contracts, not the reader's separate work and byte budgets.
export const ANALYSIS_SELECTION_LIMITS = { files: 10_000, edges: 20_000, choices: 32, scopeImports: 200 } as const;
export const MAX_ANALYSIS_ENTRIES = 5;
const paths = z.array(selectionPathSchema).max(ANALYSIS_SELECTION_LIMITS.files)
  .refine(values => new Set(values).size === values.length);
const imports = z.union([z.literal("all"), z.literal("none"), paths.max(ANALYSIS_SELECTION_LIMITS.scopeImports)]);
export const analysisScopeSchema = z.strictObject({ snapshot: snapshotIdSchema, entry: selectionPathSchema, imports,
  entries: paths.min(2).optional() })
  .refine(scope => !scope.entries || scope.entries.includes(scope.entry))
  .refine(scope => !Array.isArray(scope.imports) || !scope.imports.includes(scope.entry));

// Local field order is part of existing snapshot hashes and saved selection JSON.
const fileRequest = z.strictObject({ kind: z.literal("file"), launchRoot: launchRootSchema,
  entry: selectionPathSchema, entries: paths.min(2).optional(), scope: analysisScopeSchema.optional() });
const folderRequest = z.strictObject({ kind: z.literal("folder"), launchRoot: launchRootSchema,
  folder: z.union([z.literal("."), selectionPathSchema]) });
function consistentFileRequest(request: Pick<z.infer<typeof fileRequest>, "entry" | "entries" | "scope">): boolean {
  return (!request.entries || request.entries.includes(request.entry))
    && (!request.scope || (request.entries ?? [request.entry]).includes(request.scope.entry)
      && JSON.stringify(request.entries) === JSON.stringify(request.scope.entries));
}
// Transport coordinates are relative; the client retains and restores its local launch root.
export const analysisSelectionFileTransportRequestSchema = fileRequest.omit({ launchRoot: true }).refine(consistentFileRequest);
export const analysisSelectionTransportRequestSchema = z.discriminatedUnion("kind", [
  analysisSelectionFileTransportRequestSchema, folderRequest.omit({ launchRoot: true }),
]);
export const analysisSelectionRequestSchema = z.discriminatedUnion("kind", [
  fileRequest.refine(consistentFileRequest), folderRequest,
]);

export const selectionFileSchema = z.strictObject({ path: selectionPathSchema, role: z.enum(["entry", "imported-helper"]),
  hash: z.string().regex(/^[a-f\d]{64}$/), size: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) });
export const selectionCompletenessSchema = z.strictObject({ complete: z.boolean(),
  frontierCount: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) })
  .refine(value => !value.complete || value.frontierCount === 0);

// Only buildAgentManifests supplies these sets. Validation checks consistency, never reachability.
export const provenScopeChoiceSchema = z.strictObject({ id: snapshotIdSchema, scope: analysisScopeSchema,
  includes: paths.min(1), omitted: paths, coverage: z.literal("entry-imports").optional() }).refine(choice => {
  if (!choice.includes.includes(choice.scope.entry) || choice.omitted.some(path => choice.includes.includes(path))) return false;
  const selected = choice.scope.imports;
  if (selected === "all") return true;
  const expected = [choice.scope.entry, ...(selected === "none" ? [] : selected)];
  return expected.length === choice.includes.length && expected.every(path => choice.includes.includes(path));
});

const result = {
  schemaVersion: z.literal(1), launchRoot: launchRootSchema, snapshot: snapshotIdSchema, resolverVersion: snapshotIdSchema,
  files: z.array(selectionFileSchema).min(1).max(ANALYSIS_SELECTION_LIMITS.files)
    .refine(files => new Set(files.map(file => file.path)).size === files.length),
  edges: z.array(resolvedImportSchema).max(ANALYSIS_SELECTION_LIMITS.edges),
  refusedEdges: z.array(refusedImportSchema).max(ANALYSIS_SELECTION_LIMITS.edges),
  completeness: selectionCompletenessSchema,
  choices: z.array(provenScopeChoiceSchema).max(ANALYSIS_SELECTION_LIMITS.choices),
};

// This is the membership owner's answer, not a second importer manifest or a file walker.
// In file mode the repository inventory is rooted at launchRoot, so every relative path shares that boundary.
const resultVariants = [
  z.strictObject({ ...result, kind: z.literal("file"), entry: selectionPathSchema, entries: paths.min(2).optional(),
    entrySets: z.array(z.strictObject({ entry: selectionPathSchema, includes: paths.min(1) })).max(ANALYSIS_SELECTION_LIMITS.choices).optional() }),
  z.strictObject({ ...result, kind: z.literal("folder"), folder: z.union([z.literal("."), selectionPathSchema]) }),
] as const;
const transportResultVariants = [resultVariants[0].omit({ launchRoot: true }), resultVariants[1].omit({ launchRoot: true })] as const;
function consistentMembership(value: z.infer<(typeof transportResultVariants)[number]>): boolean {
  if (value.completeness.complete && value.refusedEdges.some(edge => edge.reason === "not-selected" || isUnresolvedImport(edge))) return false;
  const entries = value.files.filter(file => file.role === "entry").map(file => file.path);
  if (entries.length === 0 || value.kind === "file" && (value.entries
    ? !value.entries.includes(value.entry) || entries.some(entry => !value.entries!.includes(entry))
    : entries.length !== 1 || entries[0] !== value.entry)) return false;
  if (new Set(value.choices.map(choice => choice.id)).size !== value.choices.length) return false;
  const files = new Set(value.files.map(file => file.path));
  if (value.kind === "file" && value.entrySets && (!value.entries
    || new Set(value.entrySets.map(set => set.entry)).size !== value.entrySets.length
    || value.entrySets.some(set => !entries.includes(set.entry) || !set.includes.includes(set.entry)
      || set.includes.some(path => !files.has(path))))) return false;
  return value.choices.every(choice => choice.scope.snapshot === value.snapshot && entries.includes(choice.scope.entry)
    && (value.kind !== "file" || value.entries !== undefined || choice.scope.entry === value.entry)
    && (value.kind !== "file" || !value.entries || JSON.stringify(choice.scope.entries) === JSON.stringify(value.entries))
    && (value.kind !== "file" || choice.scope.imports !== "all" || choice.omitted.length === 0)
    && choice.includes.every(path => files.has(path)) && choice.omitted.every(path => files.has(path))
    && choice.includes.length + choice.omitted.length === files.size);
}
export const analysisSelectionTransportResultSchema = z.discriminatedUnion("kind", transportResultVariants).refine(consistentMembership);
export const analysisSelectionResultSchema = z.discriminatedUnion("kind", resultVariants).refine(consistentMembership);

export type AnalysisScope = z.infer<typeof analysisScopeSchema>;
export type AnalysisSelectionRequest = z.infer<typeof analysisSelectionRequestSchema>;
export type AnalysisSelectionTransportRequest = z.infer<typeof analysisSelectionTransportRequestSchema>;
export type SelectionFile = z.infer<typeof selectionFileSchema>;
export type SelectionCompleteness = z.infer<typeof selectionCompletenessSchema>;
export type ProvenScopeChoice = z.infer<typeof provenScopeChoiceSchema>;
export type AnalysisSelectionResult = z.infer<typeof analysisSelectionResultSchema>;
export type AnalysisSelectionTransportResult = z.infer<typeof analysisSelectionTransportResultSchema>;

/**
 * Retain indexes for distinct, nonempty file sets inside the current scope, normally smaller than it.
 * requirePrompt also demands proven fit and an included resolved prompt, and disallows the
 * identical-scope exception used to explain a known oversized file. Without it, fit may be unknown,
 * and allowCurrent also retains the identical scope.
 */
export function analysisChoiceIndexes(input: {
  currentPaths: readonly string[];
  candidates: readonly { files: readonly string[]; fits: boolean | "unknown"; promptPath?: string }[];
  requirePrompt?: boolean;
  allowCurrent?: boolean;
}): number[] {
  const current = new Set(input.currentPaths), seen = new Set<string>();
  return input.candidates.flatMap((candidate, index) => {
    const files = new Set(candidate.files);
    if (!files.size || [...files].some(path => !current.has(path))) return [];
    if (input.requirePrompt && (candidate.fits !== true || !candidate.promptPath || !files.has(candidate.promptPath))) return [];
    // Retain a known oversized file so the product can explain why it cannot run alone.
    if (files.size === current.size && (input.requirePrompt || candidate.fits !== false && !input.allowCurrent)) return [];
    const key = JSON.stringify([...files].sort());
    if (seen.has(key)) return [];
    seen.add(key);
    return [index];
  });
}

/** Compare the original inventory with the final displayed and selected unions. */
export function analysisChoiceCoverage(input: {
  paths: readonly string[]; candidates: readonly { files: readonly string[] }[]; selectedIndexes?: readonly number[];
}): { unofferedPaths: string[]; unselectedPaths: string[] } {
  const offered = new Set(input.candidates.flatMap(candidate => [...candidate.files]));
  const selectedIndexes = new Set(input.selectedIndexes);
  const selected = new Set(input.candidates.flatMap((candidate, index) => selectedIndexes.has(index) ? [...candidate.files] : []));
  const paths = [...new Set(input.paths)];
  return { unofferedPaths: paths.filter(path => !offered.has(path)),
    unselectedPaths: input.selectedIndexes === undefined ? [] : paths.filter(path => !selected.has(path)) };
}
