import { z } from "zod";

// Keep bootstrap imports free of process-schema evaluation before hardening.
// A test checks this against the contract until its constant has an import-free owner.
export const ENGINE_MAX_FRAME_BYTES = 2 * 1024 * 1024;

// The native fixture keeps its data-only shapes; production injects the frozen schemas.
export const engineInputSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("load"), code: z.string().min(1) }).strict(),
  z.object({ type: z.literal("input"), value: z.json() }).strict(),
]);
export const engineOutputSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready") }).strict(),
  z.object({ type: z.literal("result"), value: z.json() }).strict(),
  z.object({ type: z.literal("error"), code: z.enum([
    "protocol_error", "invalid_state", "load_failed", "execution_failed", "startup_failed",
  ]) }).strict(),
]);
export type EngineInput = z.infer<typeof engineInputSchema>;
export type EngineOutput = z.infer<typeof engineOutputSchema>;
type Direction = "input" | "output" | z.ZodType;
type Message<D extends Direction> = D extends z.ZodType ? z.output<D> : D extends "input" ? EngineInput : EngineOutput;

export class EngineProtocolError extends Error {
  constructor() { super("Invalid engine frame"); }
}

export function decodeEngineJson(bytes: Uint8Array): unknown {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw new EngineProtocolError(); }
}

function checkedMessage<D extends Direction>(message: unknown, direction: D): Message<D> {
  return messageSchema(direction).parse(message) as Message<D>;
}

function messageSchema(direction: Direction): z.ZodType {
  if (direction === "input") return engineInputSchema;
  if (direction === "output") return engineOutputSchema;
  return direction;
}

export function encodeEngineFrame(message: unknown, direction: Direction): Buffer {
  try {
    const payload = Buffer.from(JSON.stringify(checkedMessage(message, direction)), "utf8");
    if (payload.length === 0 || payload.length > ENGINE_MAX_FRAME_BYTES) throw new EngineProtocolError();
    const frame = Buffer.allocUnsafe(payload.length + 4);
    frame.writeUInt32BE(payload.length, 0);
    payload.copy(frame, 4);
    return frame;
  } catch { throw new EngineProtocolError(); }
}

/** Keeps at most one bounded frame while accepting split headers and coalesced frames. */
export class EngineFrameDecoder<D extends Direction> {
  private readonly header = Buffer.alloc(4);
  private headerBytes = 0;
  private payload: Buffer | undefined;
  private payloadBytes = 0;
  private finished = false;

  constructor(private readonly direction: D) {}

  *frames(chunk: Uint8Array): Generator<Message<D>> {
    try {
      if (this.finished) throw new EngineProtocolError();
      let offset = 0;
      while (offset < chunk.length) {
        if (!this.payload) {
          const count = Math.min(4 - this.headerBytes, chunk.length - offset);
          this.header.set(chunk.subarray(offset, offset + count), this.headerBytes);
          this.headerBytes += count;
          offset += count;
          if (this.headerBytes !== 4) continue;
          const length = this.header.readUInt32BE(0);
          if (length === 0 || length > ENGINE_MAX_FRAME_BYTES) throw new EngineProtocolError();
          this.payload = Buffer.allocUnsafe(length);
          this.payloadBytes = 0;
        }
        const count = Math.min(this.payload.length - this.payloadBytes, chunk.length - offset);
        this.payload.set(chunk.subarray(offset, offset + count), this.payloadBytes);
        this.payloadBytes += count;
        offset += count;
        if (this.payloadBytes !== this.payload.length) continue;
        const payload = this.payload;
        this.payload = undefined;
        this.headerBytes = 0;
        yield checkedMessage(decodeEngineJson(payload), this.direction);
      }
    } catch {
      this.finished = true;
      this.payload = undefined;
      throw new EngineProtocolError();
    }
  }

  push(chunk: Uint8Array): Message<D>[] { return [...this.frames(chunk)]; }

  finish(): void {
    const incomplete = this.headerBytes !== 0 || this.payload !== undefined;
    const finished = this.finished;
    this.finished = true;
    this.payload = undefined;
    if (finished || incomplete) throw new EngineProtocolError();
  }
}
