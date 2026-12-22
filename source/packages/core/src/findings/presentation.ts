import type { FindingWording } from "../analysis/headlines/types";

type WordingInput = { headline?: string | null; ifLeft?: string | null };
type PresentationInput = { title: string; severity?: string | null } & WordingInput;

// Decimal punctuation is a quantity, not a sentence boundary.
export function findingWording(input: WordingInput): FindingWording | null {
  const { headline, ifLeft } = input;
  if (typeof headline !== "string" || typeof ifLeft !== "string") return null;
  if (![headline, ifLeft].every(line => line.trim() && !/[\r\n\u2028\u2029\u2014]/u.test(line))) return null;
  const consequence = ifLeft.replace(/\d+(?:[.,]\d+)*/g, "").trim();
  if (/[.!?][\s\u0022'\u201d\u2019)\]]*\S/u.test(consequence)) return null;
  return { headline, ifLeft };
}

export function findingPresentation(input: PresentationInput) {
  const pair = findingWording(input);
  const priorityLabel = input.severity === "critical" || input.severity === "high" ? "High"
    : input.severity === "medium" ? "Medium" : input.severity === "low" ? "Low" : "Priority unavailable";
  return { displayTitle: pair?.headline ?? input.title, ifLeft: pair?.ifLeft ?? null,
    ifLeftLine: pair ? `If left: ${pair.ifLeft}` : null, priorityLabel };
}

/** Structured surfaces keep the original title and the same complete pair selected for text. */
export function findingDisplayFields<T extends PresentationInput>(input: T): Omit<T, "headline" | "ifLeft"> & { headline?: string; ifLeft?: string } {
  const fields = { ...input };
  delete fields.headline;
  delete fields.ifLeft;
  const { displayTitle, ifLeft } = findingPresentation(input);
  return { ...fields, ...(ifLeft === null ? {} : { headline: displayTitle, ifLeft }) };
}
