import { z } from "zod";
import { selectionPathSchema, snapshotIdSchema } from "../../contracts/selection-paths";

const text = z.string().refine(value => value.trim().length > 0);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const integer = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const location = { repo: snapshotIdSchema, path: selectionPathSchema };
export const checkFixEvidenceSchema = z.strictObject({ ...location, line: integer.min(1), quote: text });
export const checkFixFindingSchema = z.strictObject({
  findingId: snapshotIdSchema, seq: integer.min(1), evidenceHash: hash,
  finding: z.strictObject({ title: text, cause: text, sites: z.array(checkFixEvidenceSchema).min(1),
    targets: z.array(z.strictObject(location)) }),
});
export const checkFixFileSchema = z.strictObject({ ...location, hash, size: integer, complete: z.boolean() });

function uniqueFiles(files: readonly { repo: string; path: string }[]): boolean {
  return new Set(files.map(file => JSON.stringify([file.repo, file.path]))).size === files.length;
}
export const checkFixFilesSchema = z.array(checkFixFileSchema).refine(uniqueFiles);
export const checkFixInputSchema = z.strictObject({ ...checkFixFindingSchema.shape,
  projectId: snapshotIdSchema, filesHash: hash,
  files: z.array(checkFixFileSchema.extend({ text: z.string() })).refine(uniqueFiles),
});
export const checkFixVerdictSchema = z.strictObject({ findingId: snapshotIdSchema,
  verdict: z.enum(["still_present", "gone", "unsure"]),
  reason: text.max(300).regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u),
  evidence: checkFixEvidenceSchema.nullable(),
});

export type CheckFixFinding = z.infer<typeof checkFixFindingSchema>;
export type CheckFixFile = z.infer<typeof checkFixFileSchema>;
export type CheckFixInput = z.infer<typeof checkFixInputSchema>;
export type CheckFixVerdict = z.infer<typeof checkFixVerdictSchema>;
