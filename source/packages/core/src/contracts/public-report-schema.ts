import { z } from "zod";
import { publicFinding, findingKind, findingSeverity, wording, fixDelta } from "./intake-finding";
export { publicFinding } from "./intake-finding";
export type { PublicFinding } from "./intake-finding";
import type { PublicFinding } from "./intake-finding";
import type { CleanStructure } from "../analysis/clean-structures";
import type { ProposalCounts } from "./agent-proposal";
import type { SkippedFile } from "../analysis/code-agents/skipped-files";
import { fixDeltaEdgeKindSchema } from "../data/finding-types";

// Mapping and the public projection share this vocabulary without loading model schemas.
export const NODE_FILE_ROLES = ["system prompt", "soul", "knowledge", "skill", "config", "tools", "mcp", "template", "reference", "code"] as const;
export const archNodeKindSchema = z.enum(["entry", "agent", "tool", "store", "exit"]);

export const PROJECT_ARCHITECTURE_BYTES = 256 * 1024;
const name = (bytes: number) => z.string().min(1).refine(value => value.trim().length > 0 && value.isWellFormed()
  && !/\p{Cc}|\u2028|\u2029/u.test(value) && Buffer.byteLength(value, "utf8") <= bytes);
const path = name(1024).refine(value => !value.startsWith("/") && !value.includes("\\") && !value.includes(":")
  && value.split("/").every(part => part !== "." && part !== ".." && part !== ""));
const file = z.strictObject({ path, role: z.enum(NODE_FILE_ROLES), label: name(256).optional() });
const tool = z.strictObject({ label: name(256), source: z.literal("mcp").optional() });
const architecture = z.strictObject({ version: z.literal(1),
  nodes: z.array(z.strictObject({ id: name(256), label: name(256), kind: archNodeKindSchema,
    files: z.array(file).max(256), tools: z.array(tool).max(256) })).min(1).max(1000),
  edges: z.array(z.strictObject({ from: name(256), to: name(256), kind: fixDeltaEdgeKindSchema })).max(4000),
}).refine(value => {
  const ids = new Set(value.nodes.map(node => node.id));
  return ids.size === value.nodes.length && value.edges.every(edge => ids.has(edge.from) && ids.has(edge.to));
});

// Check the original object before parsing can discard or normalize anything.
export const projectArchitectureSchema = z.unknown().refine(value => {
  try { const bytes = JSON.stringify(value); return typeof bytes === "string" && Buffer.byteLength(bytes, "utf8") <= PROJECT_ARCHITECTURE_BYTES; }
  catch { return false; }
}).pipe(architecture);
export type ProjectArchitecture = z.infer<typeof projectArchitectureSchema>;

export const SPENDING_LIMIT_NOTICE = "Some checks were skipped to keep this analysis within its spending limit.";

export type Wording = { headline?: string; ifLeft?: string };
export type PublicStructure = CleanStructure & Wording;
export type ReportInput = { repoKey: string; findings: readonly PublicFinding[]; structures: readonly PublicStructure[]; warnings: readonly string[]; limitReached?: true; proposalCounts?: ProposalCounts };
export type PublicReport = { repoKey: string; findings: PublicFinding[]; structures: PublicStructure[]; warnings: string[]; limitReached?: true; refusedFiles: SkippedFile[]; proposalCounts?: ProposalCounts; architecture?: ProjectArchitecture; displayOrder?: { defaultKeys: string[]; order?: number[] } };

// Public schemas check data shape only. Evidence, quality and membership remain engine decisions.
const string = z.string();
const nullable = string.nullable();
const count = z.number().int().nonnegative().safe();
const line = z.number().int().positive().safe();

const knowledge = z.strictObject({ path: string.optional(), startLine: line, endLine: line });
// Existing proposal cleanup owns coordinate validity; the wire must not tighten its accepted output.
const proposalCoordinate = z.number();
const structureBody = z.strictObject({
  subKind: z.enum(["split_monolith", "single_source", "fold_patches", "extract_subagent", "merge_subagents", "move_rule", "move_tool", "reorder"]),
  kind: findingKind, severity: findingSeverity, title: string, cause: string, summary: string.optional(),
  evidence: z.array(z.strictObject({ path: string, line, excerpt: string })),
  files: z.array(z.strictObject({ path: string, action: z.enum(["create", "shrink", "edit", "delete"]),
    role: z.enum(["system prompt", "soul", "knowledge", "skill", "config", "tools", "mcp", "template", "reference", "log", "code"]),
    unit: string, loadMode: z.enum(["always", "on_demand", "never"]), loadVia: nullable, purpose: string,
    frontmatter: z.strictObject({ name: string, description: string, tools: z.array(string) }).nullable() })),
  segments: z.array(z.strictObject({ path: string, startLine: proposalCoordinate, endLine: proposalCoordinate, to: string,
    disposition: z.enum(["move", "fold_into", "remove_duplicate", "remove_superseded"]),
    into: z.strictObject({ path: string, line: proposalCoordinate }).nullable(), childRef: nullable, heading: nullable, reason: string })),
  additions: z.array(z.strictObject({ path: string, text: string, kind: z.enum(["pointer", "handoff", "reference_update"]), heading: nullable })),
  reorder: z.strictObject({ path: string, startLine: proposalCoordinate, endLine: proposalCoordinate,
    steps: z.array(z.strictObject({ from: line, reason: nullable })) }).nullable(),
  toolMoves: z.array(z.strictObject({ tool: string, fromUnit: string, toUnit: string, reason: string, fromPath: nullable, toPath: nullable })),
  motivation: z.array(z.strictObject({ kind: string, reason: string, evidence: string })).optional(),
  outcomes: z.array(z.strictObject({ improvement: string, measurement: string })).optional(),
  split: z.strictObject({ root: string.optional(), frontDoor: z.strictObject({ name: string.optional(), job: string, skills: z.array(string) }),
    subAgents: z.array(z.strictObject({ name: string, job: string, description: string, path: string, handoff: string.optional(),
      resolves: z.array(string).optional(), skills: z.array(z.strictObject({ name: string, from: string, to: string })),
      tools: z.array(string), noTools: z.boolean().optional(), movedKnowledge: z.array(knowledge), neededKnowledge: z.array(knowledge) })),
  }).optional(),
});
const structureDelta = z.strictObject({
  nodes: z.array(fixDelta.shape.nodes.element.extend({ change: z.enum(["added", "edited", "removed"]), label: nullable.optional() })),
  edges: z.array(fixDelta.shape.edges.element.extend({ kind: z.enum(["invokes", "delegates", "reads", "writes", "emits"]), change: z.enum(["added", "edited", "removed"]), detail: nullable.optional() })),
  files: z.array(z.strictObject({ path: string, role: structureBody.shape.files.element.shape.role, node: string,
    change: z.enum(["added", "removed", "moved", "shrunk", "grown", "reordered"]), fromNode: string.optional(), fromPath: string.optional(), segments: count })),
  tools: z.array(z.strictObject({ label: string, fromNode: string, toNode: string })),
});
export const publicStructure = z.strictObject({ repo: string, children: z.array(z.strictObject({ ref: string, how: string })),
  sourceHashes: z.record(string, string), body: structureBody, delta: structureDelta, ...wording }) satisfies z.ZodType<PublicStructure>;
export const readRefusal = z.enum(["secret", "secret-content", "hidden", "excluded", "wrong-type", "too-large", "empty", "out-of-scope",
  "allowance", "total", "scan-limit", "tool-limit", "missing", "unreadable", "over-budget", "not-part-of-agent"]);
export const proposalRejectionReason = z.enum([...readRefusal.options, "coding-guide", "duplicate"]);
const proposalCounts = z.strictObject({ fromProposal: count, fromRulesOnly: count, rejected: count,
  rejectedByReason: z.partialRecord(proposalRejectionReason, count) }) satisfies z.ZodType<ProposalCounts>;
export const publicReportSchema = z.strictObject({ repoKey: string, findings: z.array(publicFinding), structures: z.array(publicStructure),
  warnings: z.array(string), proposalCounts: proposalCounts.optional(), refusedFiles: z.array(z.strictObject({ path: string, reason: readRefusal, testFile: z.literal(true).optional() })),
  architecture: projectArchitectureSchema.optional(), limitReached: z.literal(true).optional(),
  displayOrder: z.strictObject({ defaultKeys: z.array(z.string().max(8192)).max(3), order: z.array(count).optional() }).optional() }) satisfies z.ZodType<PublicReport>;
