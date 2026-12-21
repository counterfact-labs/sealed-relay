import { z } from "zod";
import { findingAudienceSchema, fixDeltaSchema, fixFactsSchema } from "../data/finding-types";
import { findingWording } from "../findings/presentation";
import { findingActivitySchema } from "./finding-activity";

// Owns both public report fields and the stricter saved-data intake profile.
const string = z.string();
const nullable = string.nullable();
const line = z.number().int().positive().safe();
export const findingKind = z.enum(["ordering", "reliability", "coverage", "cost", "safety", "correctness"]);
export const findingSeverity = z.enum(["low", "medium", "high", "critical"]);
export const wording = { headline: string.optional(), ifLeft: string.optional() };
export const fixDelta = z.strictObject({
  nodes: z.array(z.strictObject({ id: string, change: string, label: nullable })),
  edges: z.array(z.strictObject({ from: string, to: string, kind: string, change: string, detail: nullable })),
});
const sourceNotes = z.strictObject({
  sites: z.array(z.strictObject({ index: z.number().int().nonnegative().safe(),
    role: z.enum(["Says", "But also says", "Unclear", "Context", "Requirement", "What actually happens", "Why it's a gap", "Evidence"]),
    meaning: string, keyPhrase: string })),
  support: z.enum(["supported", "partly", "not_supported"]), supportNote: string,
  counterEvidence: z.array(z.strictObject({ repo: string, path: string, line, excerpt: string, meaning: string })),
});
export const publicFinding = z.strictObject({
  kind: findingKind, severity: findingSeverity, title: string, cause: string, summary: nullable, category: nullable, question: nullable,
  audience: findingAudienceSchema.optional(),
  activity: findingActivitySchema.optional(),
  siteRepo: nullable, site: z.strictObject({ path: string, line: line.nullable() }).nullable(), excerpt: nullable,
  otherSites: z.array(z.strictObject({ repo: string, path: string, line, excerpt: string })),
  fixes: z.array(z.strictObject({ title: string, approach: string, kind: z.enum(["code", "prompt"]),
    targetFiles: z.array(z.strictObject({ path: string, create: z.boolean().nullable() })), expectedOutcome: string,
    summary: nullable, impact: nullable, confidence: nullable, objective: nullable, status: nullable, blockedBy: nullable,
    alsoFixes: z.array(string).nullable(), delta: fixDelta.nullable(),
  })),
  sourceNotes: sourceNotes.nullable().optional(), ...wording,
});
export type PublicFinding = z.infer<typeof publicFinding>;

// These additional limits are measured before the CLI enables them; existing wire shapes stay compatible.
export const RESULT_CHECK_LIMITS = Object.freeze({ findings: 20_000, textBytes: 4096, quoteBytes: 2000,
  freeTextBytesPerFinding: 16 * 1024 });
export const RESULT_CHECK_FREE_TEXT_BYTES = RESULT_CHECK_LIMITS.freeTextBytesPerFinding * RESULT_CHECK_LIMITS.findings;

export function validIntakeText(value: unknown): boolean {
  if (typeof value === "string") return !value.includes("\0") && !/[\uD800-\uDFFF]/u.test(value);
  return value === null || typeof value !== "object" || Object.values(value).every(validIntakeText);
}

function withinFieldBytes(value: string, quote: boolean): boolean {
  return new TextEncoder().encode(value).byteLength <= (quote ? RESULT_CHECK_LIMITS.quoteBytes : RESULT_CHECK_LIMITS.textBytes);
}

const quoteFields = new Set(["excerpt", "keyPhrase"]);
export function isResultQuotePath(path: readonly (string | number)[]): boolean {
  return quoteFields.has(String(path.at(-1)));
}

function shortFindingFields(value: unknown, path: readonly string[] = []): boolean {
  // Legacy intake gave activity evidence the ordinary limit; strict result checking applies quote limits to it too.
  if (typeof value === "string") return withinFieldBytes(value, isResultQuotePath(path) && path[0] !== "activity");
  return value === null || typeof value !== "object"
    || Object.entries(value).every(([key, item]) => shortFindingFields(item, [...path, key]));
}

const fields = publicFinding.shape;
export const nonblankText = string.min(1).refine(value => value.trim().length > 0);
const intakeDelta = fixDeltaSchema.extend({
  nodes: z.array(fixDeltaSchema.shape.nodes.element.strict()),
  edges: z.array(fixDeltaSchema.shape.edges.element.strict()),
}).strict();
const intakeFixFields = fields.fixes.element.shape;
// Keep the legacy parse order: completion records retry the exact serialized intake body.
const intakeFix = z.strictObject({
  title: intakeFixFields.title.min(1), approach: intakeFixFields.approach.min(1), kind: intakeFixFields.kind,
  targetFiles: z.array(intakeFixFields.targetFiles.element.extend({ path: string.min(1) })),
  ...fixFactsSchema.shape, delta: intakeDelta.nullable(), expectedOutcome: intakeFixFields.expectedOutcome,
});
export const intakeFinding = z.strictObject({
  ...publicFinding.pick({ kind: true, severity: true }).shape,
  title: fields.title.min(1), cause: fields.cause.min(1), summary: fields.summary,
  site: fields.site.unwrap().extend({ path: string.min(1) }).nullable(), excerpt: fields.excerpt, category: fields.category,
  otherSites: z.array(z.strictObject({ path: string.min(1), line,
    excerpt: string.trim().min(1), repo: nonblankText })),
  question: fields.question, fixes: z.array(intakeFix).min(1), activity: fields.activity, audience: fields.audience, siteRepo: nonblankText.nullable(),
  sourceNotes: sourceNotes.nullable().optional(), ...wording,
}).refine(value => shortFindingFields(value))
  .refine(value => value.headline === undefined && value.ifLeft === undefined || findingWording(value) !== null);

export const resultCheckFinding = publicFinding.superRefine((finding, context) => {
  let freeTextBytes = 0;
  function check(value: unknown, path: (string | number)[]) {
    if (typeof value === "string") {
      const quote = isResultQuotePath(path);
      if (!quote) freeTextBytes += new TextEncoder().encode(value).byteLength;
      if (!withinFieldBytes(value, quote) || !validIntakeText(value)) {
        context.addIssue({ code: "custom", path, message: "Invalid result text" });
      }
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => check(item, [...path, index]));
    } else if (value !== null && typeof value === "object") {
      Object.entries(value).forEach(([key, item]) => check(item, [...path, key]));
    }
  }
  check(finding, []);
  if (freeTextBytes > RESULT_CHECK_LIMITS.freeTextBytesPerFinding) {
    context.addIssue({ code: "custom", message: "Result text exceeds the finding budget" });
  }
});
export const resultCheckFindings = z.array(resultCheckFinding).max(RESULT_CHECK_LIMITS.findings);
