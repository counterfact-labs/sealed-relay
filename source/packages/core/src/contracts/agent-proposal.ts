import { z } from "zod";
import { posix } from "node:path";
import type { SkippedFile } from "../analysis/code-agents/skipped-files";

export type AgentProposal = {
  agentName: string;
  files: { path: string; role: "prompt" | "tools" | "model-calling code" | "config" | "other"; source?: "folder" }[];
};
export type ProposalRejectionReason = SkippedFile["reason"] | "coding-guide" | "duplicate";
export type ProposalOmission = { path: string; reason: ProposalRejectionReason; proposalIndex: number };
export type ProposalCounts = {
  fromProposal: number;
  fromRulesOnly: number;
  rejected: number;
  rejectedByReason: Partial<Record<ProposalRejectionReason, number>>;
};

export function proposalWhollyRefused(counts: ProposalCounts | undefined): boolean {
  return counts?.fromProposal === 0 && counts.rejected > 0;
}

export const proposalWhollyRejected = proposalWhollyRefused;

/** Proposals use the same repository-relative spelling on every host. */
export function normalizeProposalPath(path: string): string {
  return posix.normalize(path.replace(/\\/g, "/"));
}

/** Folder expansion selects paths; only named entries state a role. */
export function namedProposalRoles(files: readonly AgentProposal["files"][number][]): ReadonlyMap<string, AgentProposal["files"][number]["role"]> {
  const roles = new Map<string, AgentProposal["files"][number]["role"]>();
  for (const file of files) {
    const path = normalizeProposalPath(file.path);
    if (file.source !== "folder" && !roles.has(path)) roles.set(path, file.role);
  }
  return roles;
}

// Check both path separators so a proposal has the same meaning on every host.
const proposalFile = z.object({
    path: z.string().min(1).max(512).regex(/^(?![A-Za-z]:)(?![/\\])(?!.*(?:^|[/\\])\.\.(?:[/\\]|$))[^\p{C}\p{Zl}\p{Zp}]+$/u)
      .describe("Paths are relative to the agent folder."),
    role: z.enum(["prompt", "tools", "model-calling code", "config", "other"]),
    source: z.literal("folder").optional(),
});
const proposalFiles = <T extends z.ZodType<AgentProposal["files"][number]>>(file: T) => z.array(file).max(200);
export const agentProposalSchema = z.object({
  agentName: z.string().min(1).max(200).regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u),
  files: proposalFiles(proposalFile),
});

/** Transport rejects unknown fields while preserving the source proposal owner's rules. */
export const strictAgentProposalSchema = agentProposalSchema.strict().extend({ files: proposalFiles(proposalFile.strict()) });
