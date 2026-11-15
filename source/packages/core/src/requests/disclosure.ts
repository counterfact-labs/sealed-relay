import { z } from "zod";
import type { RequestRegistry } from "../llm/build-request";

export type DisclosureResult = { ok: true; answer: unknown; redacted: false } | { ok: false; reason?: "schema_refusal" };
type Index = { literal: ReadonlySet<string>; normalized: ReadonlyMap<number, ReadonlySet<string>> };
const indexes = new WeakMap<RequestRegistry, Index>();
const literalLength = 80, normalizedLength = 48, shortEntryLength = 32;
// Common lookalikes must not make copied wording invisible to the comparison.
const lookalikes: Readonly<Record<string, string>> = {
  а: "a", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x", і: "i", ј: "j", к: "k", м: "m", т: "t", в: "b", н: "h",
  α: "a", ε: "e", ο: "o", ρ: "p", ι: "i", κ: "k", τ: "t", χ: "x", ν: "v",
};
function normalize(text: string): string {
  return text.normalize("NFKD").toLowerCase().replace(/[\p{M}\p{Default_Ignorable_Code_Point}]/gu, "")
    .replace(/[аеорсухіјкмтвнαεορικτχν]/gu, char => lookalikes[char]).replace(/[^\p{L}\p{N}]/gu, "");
}
function* descriptions(value: unknown): Generator<string> {
  if (value === null || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (key === "description" && typeof child === "string") yield child;
    else yield* descriptions(child);
  }
}
function indexFor(registry: RequestRegistry): Index {
  const cached = indexes.get(registry);
  if (cached) return cached;
  // Only the immutable private registry is indexed, never rendered customer inputs.
  const texts = Object.values(registry.templates).flatMap(template => [template.prompt, template.system ?? "",
    ...(template.promptBlocks ?? []).map(block => block.text)]).concat(Object.values(registry.includes ?? {}),
    Object.values(registry.descriptions ?? {}), Object.values(registry.answerFormats).flatMap(schema => [...descriptions(z.toJSONSchema(schema))]));
  const index = { literal: new Set<string>(), normalized: new Map<number, Set<string>>() };
  for (const text of new Set(texts)) {
    for (let start = 0; start <= text.length - literalLength; start++) index.literal.add(text.slice(start, start + literalLength));
    // Placeholder names describe input slots, not secret wording.
    const normalized = normalize(text.replace(/\{\{[^{}]*\}\}/g, ""));
    // Short runs of public field names and ordinary descriptions also occur in safe answers.
    // Short private entries remain protected in full rather than losing their protection entirely.
    const length = Math.min(normalizedLength, normalized.length);
    if (length < shortEntryLength) continue;
    const runs = index.normalized.get(length) ?? new Set<string>();
    index.normalized.set(length, runs);
    for (let start = 0; start <= normalized.length - length; start++) {
      const run = normalized.slice(start, start + length);
      // Short repeated characters and separators are not distinctive wording.
      if (new Set(run).size >= 8) runs.add(run);
    }
  }
  indexes.set(registry, index);
  return index;
}
function overlaps(text: string, runs: ReadonlySet<string>, length: number): boolean {
  for (let start = 0; start <= text.length - length; start++) if (runs.has(text.slice(start, start + length))) return true;
  return false;
}
function* decode(text: string): Generator<string> {
  let result = text;
  // A fixed number of decoding passes bounds work without truncating accepted answers.
  for (let pass = 0; pass < 2; pass++) {
    const before = result;
    result = result.replace(/\\u([a-f\d]{4})|\\x([a-f\d]{2})/gi, (_, unicode, hex) => String.fromCharCode(parseInt(unicode ?? hex, 16)));
    yield result;
    result = result.replace(/(?:%[a-f\d]{2})+/gi, encoded => { try { return decodeURIComponent(encoded); } catch { return encoded; } });
    yield result;
    result = result.replace(/&#(x[a-f\d]+|\d+);/gi, (encoded, number: string) => {
      const point = number[0].toLowerCase() === "x" ? parseInt(number.slice(1), 16) : Number(number);
      return point <= 0x10ffff ? String.fromCodePoint(point) : encoded;
    });
    yield result;
    result = result.replace(/&(?:nbsp|amp|lt|gt|quot|apos);/gi, encoded => ({ "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" })[encoded.toLowerCase()]!);
    yield result;
    result = result.replace(/[a-z\d+/_-]+={0,2}/gi, encoded => {
      if (encoded.length < 2) return encoded;
      for (const encoding of ["hex", "base64"] as const) {
        if (encoding === "hex" && (!/^[a-f\d]+$/i.test(encoded) || encoded.length % 2 !== 0)) continue;
        const bytes = Buffer.from(encoded, encoding);
        // Node accepts malformed base64; only canonical fragments are decoding candidates.
        if (encoding === "base64" && bytes.toString("base64url") !== encoded.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")) continue;
        const decoded = bytes.toString("utf8");
        if (!decoded.includes("\ufffd") && !/(?![\t\r\n])\p{Cc}/u.test(decoded)) return decoded;
      }
      return encoded;
    });
    // A later decoding stage may change real wording that an earlier stage restored.
    yield result;
    if (result === before) break;
  }
}

/** Detect copied private wording; this does not prove the absence of semantic paraphrase. */
export function checkDisclosure(answer: unknown, registry: RequestRegistry, schema: z.ZodType): DisclosureResult {
  try {
    if (!schema.safeParse(answer).success) return { ok: false, reason: "schema_refusal" };
    const index = indexFor(registry);
    const keys: string[] = [], values: string[] = [], ordered: string[] = [];
    const ancestors = new Set<object>();
    function visit(value: unknown): void {
      if (typeof value === "string") { values.push(value); ordered.push(value); }
      else if (value !== null && typeof value === "object") {
        if (ancestors.has(value)) throw new Error();
        ancestors.add(value);
        if (Array.isArray(value)) value.forEach(visit);
        else for (const [key, child] of Object.entries(value)) { keys.push(key); ordered.push(key); visit(child); }
        ancestors.delete(value);
      }
    }
    visit(answer);
    const disclosed = (candidate: string) => {
      if (overlaps(candidate, index.literal, literalLength)) return true;
      const normalized = normalize(candidate);
      for (const [length, runs] of index.normalized) {
        if (length === normalizedLength) {
          if (overlaps(normalized, runs, length)) return true;
        } else for (const run of runs) if (normalized.includes(run)) return true;
      }
      return false;
    };
    for (const parts of [values, keys, ordered]) {
      const text = parts.join("");
      if (disclosed(text)) return { ok: false };
      for (const candidate of decode(text)) if (disclosed(candidate)) return { ok: false };
      const views = parts.map(part => [part, ...decode(part)]);
      // Fragments can be encoded separately, including padded or mixed-encoding fields.
      for (let step = 1; views.some(fragment => step < fragment.length); step++) {
        if (disclosed(views.map(fragment => fragment[Math.min(step, fragment.length - 1)]).join(""))) return { ok: false };
      }
    }
    return { ok: true, answer, redacted: false };
  } catch {
    // Neither schema failures nor corpus errors may expose the private text in a cause or log.
    return { ok: false, reason: "schema_refusal" };
  }
}
