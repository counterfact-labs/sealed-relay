import { z } from "zod";
import { publicReportSchema } from "./public-report-schema";
import { isResultQuotePath } from "./intake-finding";
export { isResultQuotePath } from "./intake-finding";
import type { ResultLimits } from "./relay-analysis";

type Field = Readonly<{ pointer: string; kind: "string" | "array" }>;
type Shape = { type?: string | string[]; properties?: Record<string, Shape>; items?: Shape;
  additionalProperties?: boolean | Shape; anyOf?: Shape[] };
const reportShape = z.toJSONSchema(publicReportSchema) as Shape;
const escape = (key: string) => key.replaceAll("~", "~0").replaceAll("/", "~1");
const hasType = (shape: Shape, type: string) => shape.type === type || Array.isArray(shape.type) && shape.type.includes(type);

function inventory(shape: Shape, pointer: string, fields: Map<string, Field>): void {
  for (const kind of ["string", "array"] as const) if (hasType(shape, kind)) fields.set(pointer, { pointer, kind });
  for (const alternative of shape.anyOf ?? []) inventory(alternative, pointer, fields);
  if (shape.items) inventory(shape.items, `${pointer}/*`, fields);
  for (const [key, child] of Object.entries(shape.properties ?? {})) inventory(child, `${pointer}/${escape(key)}`, fields);
  if (typeof shape.additionalProperties === "object") inventory(shape.additionalProperties, `${pointer}/*`, fields);
}

const fields = new Map<string, Field>();
inventory(reportShape, "", fields);
const knownFields = Object.freeze([...fields.values()].sort((a, b) => a.pointer.localeCompare(b.pointer)).map(field => Object.freeze(field)));

/** Measurement derives its record from the report owner's schema, including optional fields. */
export function analysisResultLimitFields(): readonly Field[] { return knownFields; }

/** Both measurement and enforcement count the original input with the same schema walk.
 * Enforcement supplies its serialized ceiling so oversized inputs refuse before traversal.
 */
export function analysisResultLimitSizes(value: unknown, serializedLimit?: number) {
  const encoder = new TextEncoder(), json = JSON.stringify(value);
  if (typeof json !== "string") throw new Error("Invalid result");
  const serializedBytes = encoder.encode(json).byteLength;
  if (serializedLimit !== undefined && serializedBytes > serializedLimit) throw new Error("Result exceeds serialized allowance");
  if (!value || typeof value !== "object" || !("report" in value)) throw new Error("Invalid result");
  const observed = new Map(knownFields.map(field => [field.pointer, { ...field, max: 0 }]));
  let reportNonquoteUtf8Bytes = 0;
  const string = (text: string, pointer: string) => {
    const bytes = encoder.encode(text).byteLength, field = observed.get(pointer)!;
    field.max = Math.max(field.max, bytes);
    if (!isResultQuotePath(pointer.split("/"))) reportNonquoteUtf8Bytes += bytes;
  };
  const visit = (shape: Shape, data: unknown, pointer: string): void => {
    if (shape.anyOf) { shape.anyOf.forEach(alternative => visit(alternative, data, pointer)); return; }
    if (hasType(shape, "string") && typeof data === "string") { string(data, pointer); return; }
    if (hasType(shape, "array") && Array.isArray(data)) {
      const field = observed.get(pointer)!;
      field.max = Math.max(field.max, data.length);
      data.forEach(item => visit(shape.items!, item, `${pointer}/*`));
      return;
    }
    if (data !== null && typeof data === "object" && !Array.isArray(data)) {
      for (const [key, child] of Object.entries(shape.properties ?? {})) {
        if (Object.hasOwn(data, key)) visit(child, Reflect.get(data, key), `${pointer}/${escape(key)}`);
      }
      if (typeof shape.additionalProperties === "object") for (const [key, item] of Object.entries(data)) {
        if (Object.hasOwn(shape.properties ?? {}, key)) continue;
        const entry = `${pointer}/*`;
        // Record keys, such as source paths, are customer text too.
        if (hasType(shape.additionalProperties, "string")) string(key, entry);
        visit(shape.additionalProperties, item, entry);
      }
    }
  };
  visit(reportShape, value.report, "");
  return { serializedBytes, reportNonquoteUtf8Bytes, fields: [...observed.values()] };
}

/** The caller validates record syntax once; no release allowance is selected here. */
export function resultWithinLimits(limits: ResultLimits): (value: unknown) => boolean {
  const maxima = new Map<string, number>();
  for (const field of limits.fields) {
    if (fields.get(field.pointer)?.kind !== field.kind || maxima.has(field.pointer)) throw new Error("Invalid result limits");
    maxima.set(field.pointer, field.max);
  }
  if (maxima.size !== fields.size) throw new Error("Incomplete result limits");
  return value => {
    try {
      const sizes = analysisResultLimitSizes(value, limits.serializedBytes);
      return sizes.reportNonquoteUtf8Bytes <= limits.freeTextUtf8Bytes
        && sizes.fields.every(field => field.max <= maxima.get(field.pointer)!);
    } catch { return false; }
  };
}
