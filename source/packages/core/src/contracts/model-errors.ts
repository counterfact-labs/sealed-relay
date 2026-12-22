/** Content-free categories that survive public and confined process boundaries. */
export class RelayFrameSizeError extends Error {
  override name = "RelayFrameSizeError";
  readonly reason = "relay_frame_too_large";
  readonly code = this.reason;
  constructor() { super("Relay request exceeds the frame budget"); }
}

export class StructuredOutputError extends Error {
  override name = "StructuredOutputError";
  readonly reason = "model_answer_invalid";
  readonly code = this.reason;
  constructor(message = "Invalid model answer") { super(message); }
}

export class RelayProtocolError extends Error {
  override name = "RelayProtocolError";
  readonly reason = "relay_protocol_invalid";
  readonly code = this.reason;
  constructor() { super("Invalid relay response"); }
}

export class ModelDeclinedError extends Error {
  override name = "ModelDeclinedError";
  readonly reason = "model_declined";
  readonly code = this.reason;
  readonly retryable = false;
  constructor() { super("model_declined"); }
}

/** Only content-free errors owned here may survive transport error sanitization. */
export function isPublicModelError(error: unknown): error is RelayFrameSizeError | StructuredOutputError | RelayProtocolError | ModelDeclinedError {
  return error instanceof RelayFrameSizeError || error instanceof StructuredOutputError || error instanceof RelayProtocolError || error instanceof ModelDeclinedError;
}
