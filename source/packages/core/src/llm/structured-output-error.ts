import { StructuredOutputError } from "../contracts/model-errors";
export { StructuredOutputError };

/** A returned answer failed a local check, so stages can distinguish it from provider errors. */
export class LocalAnswerValidationError extends StructuredOutputError {}
