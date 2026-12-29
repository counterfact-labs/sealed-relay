import { findingPresentation } from "../findings/presentation";
import type { CleanFinding } from "../analysis/schemas";
import type { SkippedFile } from "../analysis/code-agents/skipped-files";
import type { FixDelta } from "../data/schema";
import { proposalRejectionReason } from "./public-report-schema";
import { findingActivitySchema } from "./finding-activity";
import type { PublicReport, PublicStructure, ReportInput, Wording } from "./public-report-schema";

type FindingDelta = NonNullable<CleanFinding["fixes"][number]["delta"]>;

function projectDelta(delta: FixDelta): FixDelta;
function projectDelta(delta: FindingDelta): FindingDelta;
function projectDelta(delta: FixDelta | FindingDelta) {
  return { nodes: delta.nodes.map(({ id, change, label }) => ({ id, change, ...(label === undefined ? {} : { label }) })),
    edges: delta.edges.map(({ from, to, kind, change, detail }) => ({ from, to, kind, change, ...(detail === undefined ? {} : { detail }) })) };
}

// Intake and disk output share the same evidence projection; report presentation is added separately.
export function projectPublicFinding(finding: CleanFinding & Wording, repository: (key: string | null) => string | null = key => key,
  options: { wording?: boolean } = {}): CleanFinding & Wording {
  const { kind, severity, title, cause, summary, category, question, excerpt } = finding;
  return { kind, severity, title, cause, summary, category, question, excerpt,
    ...(options.wording ? projectWording(finding) : {}),
    ...(finding.activity === undefined ? {} : { activity: findingActivitySchema.parse(finding.activity) }),
    siteRepo: repository(finding.siteRepo), site: finding.site && { path: finding.site.path, line: finding.site.line },
    otherSites: finding.otherSites.map(({ repo, path, line, excerpt }) => ({ repo: repository(repo)!, path, line, excerpt })),
    fixes: finding.fixes.map(({ title, approach, kind, targetFiles, expectedOutcome, summary, impact, confidence, objective, status, blockedBy, alsoFixes, delta }) =>
      ({ title, approach, kind, targetFiles: targetFiles.map(({ path, create }) => ({ path, create })), expectedOutcome,
        summary, impact, confidence, objective, status, blockedBy, alsoFixes: alsoFixes && alsoFixes.slice(), delta: delta && projectDelta(delta) })),
    ...(finding.sourceNotes === undefined ? {} : { sourceNotes: finding.sourceNotes && {
      sites: finding.sourceNotes.sites.map(({ index, role, meaning, keyPhrase }) => ({ index, role, meaning, keyPhrase })),
      support: finding.sourceNotes.support, supportNote: finding.sourceNotes.supportNote,
      counterEvidence: finding.sourceNotes.counterEvidence.map(({ repo, path, line, excerpt, meaning }) =>
        ({ repo: repository(repo)!, path, line, excerpt, meaning })),
    } }),
  };
}

function projectWording(value: Wording): Wording {
  const { displayTitle, ifLeft } = findingPresentation({ title: "", ...value });
  return ifLeft === null ? {} : { headline: displayTitle, ifLeft };
}

function projectStructure(proposal: PublicStructure): PublicStructure {
  const body = proposal.body;
  return { repo: proposal.repo, children: proposal.children.map(({ ref, how }) => ({ ref, how })),
    sourceHashes: Object.fromEntries(Object.entries(proposal.sourceHashes)),
    body: { subKind: body.subKind, kind: body.kind, severity: body.severity, title: body.title, cause: body.cause,
      ...(body.summary === undefined ? {} : { summary: body.summary }),
      evidence: body.evidence.map(({ path, line, excerpt }) => ({ path, line, excerpt })),
      files: body.files.map(({ path, action, role, unit, loadMode, loadVia, purpose, frontmatter }) =>
        ({ path, action, role, unit, loadMode, loadVia, purpose, frontmatter: frontmatter && {
          name: frontmatter.name, description: frontmatter.description, tools: frontmatter.tools.slice(),
        } })),
      segments: body.segments.map(({ path, startLine, endLine, to, disposition, into, childRef, heading, reason }) =>
        ({ path, startLine, endLine, to, disposition, into: into && { path: into.path, line: into.line }, childRef, heading, reason })),
      additions: body.additions.map(({ path, text, kind, heading }) => ({ path, text, kind, heading })),
      reorder: body.reorder && { path: body.reorder.path, startLine: body.reorder.startLine, endLine: body.reorder.endLine,
        steps: body.reorder.steps.map(({ from, reason }) => ({ from, reason })) },
      toolMoves: body.toolMoves.map(({ tool, fromUnit, toUnit, reason, fromPath, toPath }) => ({ tool, fromUnit, toUnit, reason, fromPath, toPath })),
      ...(body.motivation === undefined ? {} : { motivation: body.motivation.map(({ kind, reason, evidence }) => ({ kind, reason, evidence })) }),
      ...(body.outcomes === undefined ? {} : { outcomes: body.outcomes.map(({ improvement, measurement }) => ({ improvement, measurement })) }),
      ...(body.split === undefined ? {} : { split: {
        ...(body.split.root === undefined ? {} : { root: body.split.root }),
        frontDoor: { ...(body.split.frontDoor.name === undefined ? {} : { name: body.split.frontDoor.name }),
          job: body.split.frontDoor.job, skills: body.split.frontDoor.skills.slice() },
        subAgents: body.split.subAgents.map(agent => ({ name: agent.name, job: agent.job, description: agent.description, path: agent.path,
          ...(agent.handoff === undefined ? {} : { handoff: agent.handoff }),
          ...(agent.resolves === undefined ? {} : { resolves: agent.resolves.slice() }),
          skills: agent.skills.map(({ name, from, to }) => ({ name, from, to })), tools: agent.tools.slice(),
          ...(agent.noTools === undefined ? {} : { noTools: agent.noTools }),
          movedKnowledge: agent.movedKnowledge.map(projectKnowledge), neededKnowledge: agent.neededKnowledge.map(projectKnowledge),
        })),
      } }),
    },
    delta: { ...projectDelta(proposal.delta),
      files: proposal.delta.files.map(({ path, role, node, change, fromNode, fromPath, segments }) => ({ path, role, node, change, segments,
        ...(fromNode === undefined ? {} : { fromNode }), ...(fromPath === undefined ? {} : { fromPath }) })),
      tools: proposal.delta.tools.map(({ label, fromNode, toNode }) => ({ label, fromNode, toNode })),
    },
    ...projectWording(proposal),
  };
}

function projectKnowledge({ path, startLine, endLine }: { path?: string; startLine: number; endLine: number }) {
  return { ...(path === undefined ? {} : { path }), startLine, endLine };
}

// Only final user results cross this boundary. New internal fields are private by default.
export function projectPublicReport(report: ReportInput, refusedFiles: readonly SkippedFile[]): PublicReport {
  return { repoKey: report.repoKey, ...(report.limitReached ? { limitReached: true as const } : {}), findings: report.findings.map(finding => ({ ...projectPublicFinding(finding), ...projectWording(finding),
    ...(finding.audience === undefined ? {} : { audience: finding.audience }) })),
    structures: report.structures.map(projectStructure), warnings: report.warnings.slice(),
    ...(report.proposalCounts ? { proposalCounts: { fromProposal: report.proposalCounts.fromProposal,
      fromRulesOnly: report.proposalCounts.fromRulesOnly, rejected: report.proposalCounts.rejected,
      rejectedByReason: Object.fromEntries(proposalRejectionReason.options.filter(reason => report.proposalCounts!.rejectedByReason[reason] !== undefined)
        .map(reason => [reason, report.proposalCounts!.rejectedByReason[reason]])),
    } } : {}),
    refusedFiles: refusedFiles.map(({ path, reason, testFile }) => ({ path, reason, ...(testFile ? { testFile } : {}) })) };
}

// A transport redaction flag cannot be discarded before evidence is consumed.
export function unredactedAnswer<T>(reply: { answer: T; redacted: boolean }): T {
  if (reply.redacted) throw new Error("Relay refused the request: leak_refused");
  return reply.answer;
}
