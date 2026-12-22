import { z } from "zod";
import { judgeSchema, checkVerdictsSchema, checkFixReuseSchema, sourceNotesWireSchema, sourceNotesLegacyWireSchema } from "./answer-schemas";
import { findingVerdictSchema } from "../analysis/finding-verdict-schema";
import { structuresSchema, structuresSchemaFor, structureVerdictSchema, recheckVerdictSchema } from "../analysis/structure-schema";
import { opinionSchema } from "../analysis/finding-quality/opinion-schema";
import { shapeSchema, shapeSchemaFor } from "../analysis/split-check/schema";
import { findingsAnswerSchema, findingsFormat, findingsFormatVariants } from "../analysis/fix-outcome-format";
import { checkFixVerdictSchema } from "../analysis/check-fix/types";

export function answerFormats(withDescriptions: <T extends z.ZodType>(schema: T, name: string) => T = schema => schema) {
  const formats = {
    costCurve: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("propose"), candidateIds: z.array(z.string()) }),
      // Keep the public request loader small; the engine validates edits with fileEditSchema.
      z.strictObject({ kind: z.literal("materialize"), edits: z.array(z.strictObject({
        path: z.string(), beforeHash: z.string().nullable(), after: z.string().nullable(),
      })).max(100) }),
    ]),
    codeJudge: judgeSchema, findings: findingsAnswerSchema({}), scope: findingVerdictSchema, structures: structuresSchema,
    "structures-no-wording": structuresSchemaFor({ CF_MERGED_FINDING_WORDING: "0" }),
    structureScope: structureVerdictSchema, check: checkVerdictsSchema, checkFixReuse: checkFixReuseSchema, opinion: opinionSchema, checkFix: checkFixVerdictSchema,
    sourceNotes: sourceNotesLegacyWireSchema, sourceNotesValid: sourceNotesWireSchema, shape: shapeSchema, recheck: recheckVerdictSchema,
    "shape-no-wording": shapeSchemaFor({ CF_MERGED_FINDING_WORDING: "0" }),
    judge: z.object({ row: z.string().min(1).nullable() }).strict(),
    fixRuleReuseJudge: z.strictObject({ restatesExistingRule: z.enum(["yes", "no"]), reason: z.string().trim().min(1) }),
  };
  const variants = findingsFormatVariants().map(({ name, schema }) => [name, schema] as const);
  return Object.fromEntries([...Object.entries(formats), ...variants].map(([name, schema]) => [name, withDescriptions(schema, name)])) as
    typeof formats & Record<ReturnType<typeof findingsFormat>["name"], typeof formats.findings>;
}
