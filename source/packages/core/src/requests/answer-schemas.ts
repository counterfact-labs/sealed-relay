import { z } from "zod";

// Public request rendering needs provider shapes without importing the engine decisions that use them.
export const judgeSchema = z.object({ isSystemPrompt: z.boolean(), name: z.string(), reason: z.string() });
export const checkVerdictsSchema = z.object({ verdicts: z.array(z.object({
  id: z.string(), evidenceAgainst: z.string(), evidenceFor: z.string(), verdict: z.enum(["keep", "drop"]), reason: z.string(),
})) });
export const fixRevisionSchema = z.object({
  fixIndex: z.number(), approach: z.string(),
  existingRule: z.object({ repo: z.string(), path: z.string(), line: z.number(), excerpt: z.string() }),
});
export const checkFixReuseSchema = z.object({ verdicts: z.array(checkVerdictsSchema.shape.verdicts.element.extend({
  fixRevisions: z.array(fixRevisionSchema).optional(),
})) });
export type CheckVerdict = z.infer<typeof checkVerdictsSchema>["verdicts"][number] & {
  fixRevisions?: z.infer<typeof fixRevisionSchema>[];
};

// Evidence checks stay local; the enabled grammar also constrains the support vocabulary.
export const sourceNotesWireSchema = z.object({
  sites: z.array(z.object({ index: z.number(), role: z.string(), meaning: z.string(), keyPhrase: z.string() })),
  support: z.enum(["supported", "partly", "not_supported"]), supportNote: z.string(),
  counterEvidence: z.array(z.object({ repo: z.string(), path: z.string(), line: z.number(), excerpt: z.string(), meaning: z.string() })),
});
export const sourceNotesLegacyWireSchema = sourceNotesWireSchema.extend({ support: z.string() });
export type SourceNotesAnswer = z.infer<typeof sourceNotesLegacyWireSchema>;
