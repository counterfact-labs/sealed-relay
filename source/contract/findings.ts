import { z } from "zod";

export const findingSequenceSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const canonicalUuidSchema = z.uuid().transform(value => value.toLowerCase());
export const numberedFindingSchema = z.strictObject({
  id: canonicalUuidSchema, seq: findingSequenceSchema,
});
export const numberedFindingsSchema = z.array(numberedFindingSchema).max(20_000)
  .refine(values => new Set(values.map(value => value.id)).size === values.length
    && new Set(values.map(value => value.seq)).size === values.length);

/** Both intake and recovery status must refer only to their committed finding ids. */
export function matchingFindingNumbers(value: { findingIds?: string[]; findings?: { id: string }[] }): boolean {
  if (value.findings === undefined) return true;
  const ids = new Set(value.findingIds);
  return value.findings.every(finding => ids.has(finding.id));
}

/**
 * Console route to implement: GET /api/cli/projects/{projectId}/findings/{seq}.
 * Requires the signed-in bearer token and project access; no body and no charge.
 * Params: { projectId: UUID, seq: positive decimal integer }. 200: { id: UUID, seq: number }.
 * 404 means that finding does not exist in this project. The caller then loads
 * the explanation from the existing GET /api/cli/findings/{id} route, whose
 * response may add seq: number. Numbers are never resolved across projects.
 */
export const findingNumberParamsSchema = z.strictObject({
  projectId: canonicalUuidSchema, seq: z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(findingSequenceSchema),
});
export const findingNumberResponseSchema = numberedFindingSchema;
