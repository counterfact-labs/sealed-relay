import { z } from "zod";
import { wordingWireFields } from "../requests/wording-schema";
import { mergedFindingWordingEnabled, type JobSettings } from "../settings";
import { description } from "../llm/description-ref";
import { findingAudienceSchema } from "../data/finding-types";
import { findingAudienceEnabled } from "./finding-audience-switch";
import { findingActivitySchema } from "../contracts/finding-activity";
import { notActiveEnabled } from "./finding-activity-switch";
import { betterAsCodeEnabled } from "./better-as-code-switch";
import { untrustedContentCheckEnabled } from "./untrusted-content-switch";
import { sourceNotesSchema } from "./source-notes-schema";
import { findingsSchemaFor, inspectFixSchema, compactInspectFixSchema, rawFindingSchema } from "./wire-schemas";

// Selection and enumeration share these axes so a new format switch also ships in the bundle.
const FORMAT_SWITCHES = {
  wording: { setting: "CF_MERGED_FINDING_WORDING", enabled: mergedFindingWordingEnabled,
    suffix: "-no-wording", suffixWhen: false },
  expectedOutcome: { setting: "CF_FIX_EXPECTED_OUTCOME", enabled: (settings: JobSettings) => settings.CF_FIX_EXPECTED_OUTCOME !== "0",
    suffix: "-no-outcome", suffixWhen: false },
  untrustedContent: { setting: "CF_UNTRUSTED_CONTENT_CHECK", enabled: untrustedContentCheckEnabled,
    suffix: "-no-untrusted", suffixWhen: false },
  betterAsCode: { setting: "CF_FINDING_BETTER_AS_CODE", enabled: betterAsCodeEnabled,
    suffix: "-better-as-code", suffixWhen: true },
  audience: { setting: "CF_FINDING_AUDIENCE", enabled: findingAudienceEnabled,
    suffix: "-audience", suffixWhen: true },
  activity: { setting: "CF_NOT_ACTIVE_GROUP", enabled: notActiveEnabled,
    suffix: "-activity", suffixWhen: true },
} as const;
type FormatSwitches = { [K in keyof typeof FORMAT_SWITCHES]: boolean };

// Returned settings mix request switches with local-only ones; filter them before building relay inputs.
export function findingsFormat(settings: JobSettings) {
  const entries = Object.entries(FORMAT_SWITCHES).map(([key, rule]) => ({ key, rule, enabled: rule.enabled(settings) }));
  return {
    name: `findings${entries.map(({ rule, enabled }) => enabled === rule.suffixWhen ? rule.suffix : "").join("")}` as "findings" | `findings-${string}`,
    switches: Object.fromEntries(entries.map(({ key, enabled }) => [key, enabled])) as FormatSwitches,
    settings: Object.fromEntries(entries.map(({ rule, enabled }) => [rule.setting, enabled ? "1" : "0"])),
  };
}

export function findingsFormatVariants() {
  let variants: JobSettings[] = [{}];
  for (const { setting } of Object.values(FORMAT_SWITCHES)) {
    variants = variants.flatMap(settings => ["0", "1"].map(value => ({ ...settings, [setting]: value })));
  }
  return variants.map(settings => ({ ...findingsFormat(settings), schema: findingsAnswerSchema(settings) }));
}

// A nested provider object exceeds the established grammar budget; saved data stays structured.
const wireActivity: z.ZodType<string | undefined> = z.string();
const wireActivitySchema = wireActivity.catch(undefined);
// Saved checkpoints and chat fixes can predate this analysis-only wire field.
export const savedInspectFixSchema = inspectFixSchema.extend({ expectedOutcome: z.string().default("") });
const unattributedFindingSchema = rawFindingSchema.extend({ audience: findingAudienceSchema.optional().catch(undefined),
  activity: findingActivitySchema.optional().catch(undefined),
  fixes: z.array(savedInspectFixSchema).min(1), sourceNotes: sourceNotesSchema.nullable().optional().catch(null) });
const savedFindingsSchema = z.array(unattributedFindingSchema.extend({
  siteRepo: z.string().nullable().optional(),
  otherSites: rawFindingSchema.shape.otherSites.unwrap().unwrap().unwrap().element.extend({ repo: z.string().optional() }).array().nullable().default([]).catch(() => []),
}));
export type SavedFinding = z.infer<typeof savedFindingsSchema>[number];
// Provider acceptance can vary even below our local budget; keep the previous
// schema and prompt available without changing how saved fixes are read.
export function findingsAnswerSchema(settings: JobSettings) {
  const format = findingsFormat(settings);
  const complete = findingsSchemaFor(format.settings);
  const fix = format.switches.wording ? compactInspectFixSchema : inspectFixSchema;
  const base = z.object({ findings: z.array(complete.shape.findings.element.extend({
    fixes: z.array(format.switches.expectedOutcome ? fix : fix.omit({ expectedOutcome: true })).min(1),
  })) });
  const finding = format.switches.wording ? base.shape.findings.element.extend(wordingWireFields) : base.shape.findings.element.omit({ headline: true, ifLeft: true });
  // Parsing may discard a bad label while the provider still requires the field.
  const audience: z.ZodType<z.infer<typeof findingAudienceSchema> | undefined> = findingAudienceSchema.describe(description("finding-audience"));
  const withAudience = format.switches.audience ? finding.extend({ audience: audience.catch(undefined) }) : finding;
  return z.object({ findings: z.array(format.switches.activity
    ? withAudience.extend({ activity: wireActivitySchema }) : withAudience) });
}

export function parseSavedFindings(raw: unknown): SavedFinding[] {
  return savedFindingsSchema.parse(raw);
}

/** Selected parts refuse path collisions and merge before the cleaner assigns repository ownership. */
export function parseUnattributedFindings(raw: unknown): SavedFinding[] {
  return z.array(unattributedFindingSchema).parse(raw);
}
