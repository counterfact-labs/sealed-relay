import { analysisResultLimitFields, type ResultLimits } from "./relay-analysis";
import { isResultQuotePath, RESULT_CHECK_LIMITS } from "./intake-finding";

// The client release limits owner selects this reviewed report profile explicitly.
export const CANDIDATE_RESULT_LIMITS: ResultLimits = Object.freeze({
  version: 1,
  serializedBytes: 4 * 1024 * 1024,
  freeTextUtf8Bytes: 64 * 1024,
  fields: analysisResultLimitFields().map(field => Object.freeze({ ...field,
    max: field.kind === "array" ? RESULT_CHECK_LIMITS.findings
      : isResultQuotePath(field.pointer.split("/")) ? RESULT_CHECK_LIMITS.quoteBytes : RESULT_CHECK_LIMITS.textBytes,
  })),
});
Object.freeze(CANDIDATE_RESULT_LIMITS.fields);

export function resultLimitAllowances(limits: ResultLimits) {
  return { reportNonquoteUtf8Bytes: limits.freeTextUtf8Bytes,
    // Serialized bytes also bound mappings, membership and other text outside the report aggregate.
    wholeResultNonquoteUtf8Bytes: limits.serializedBytes, serializedBytes: limits.serializedBytes };
}
