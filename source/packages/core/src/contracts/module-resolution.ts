import { z } from "zod";
import { selectionPathSchema } from "./selection-paths";

export const importProvenanceSchema = z.enum(["relative", "alias", "workspace"]);
export const importRefusalReasonSchema = z.enum(["external", "missing", "ambiguous", "unsupported", "dynamic", "invalid-config",
  "out-of-scope", "symlink-escape", "hidden", "secret", "secret-content", "excluded", "unreadable", "over-limit", "not-selected"]);
const edge = { from: selectionPathSchema, specifier: z.string().min(1).max(4096) };

// Paths are relative to the resolver's repository inventory, never to the importing file.
export const resolvedImportSchema = z.strictObject({ ...edge, status: z.literal("resolved"), path: selectionPathSchema,
  provenance: importProvenanceSchema });
// A refusal has no target path: an unproven specifier must never authorize a read.
export const refusedImportSchema = z.strictObject({ ...edge, status: z.literal("refused"),
  provenance: importProvenanceSchema.nullable(), reason: importRefusalReasonSchema });
export const moduleResolutionSchema = z.discriminatedUnion("status", [resolvedImportSchema, refusedImportSchema]);

export type ImportProvenance = z.infer<typeof importProvenanceSchema>;
export type ImportRefusalReason = z.infer<typeof importRefusalReasonSchema>;
export type ResolvedImport = z.infer<typeof resolvedImportSchema>;
export type RefusedImport = z.infer<typeof refusedImportSchema>;
export type ModuleResolution = z.infer<typeof moduleResolutionSchema>;

export function isUnresolvedImport(edge: RefusedImport): boolean {
  return edge.reason !== "external" && edge.reason !== "not-selected";
}
