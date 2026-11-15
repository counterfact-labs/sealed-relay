import { z } from "zod";
import { createHash } from "node:crypto";

const count = z.number().int().nonnegative().safe();
const positive = count.positive();
export const chunkLimitsSchema = z.strictObject({ frameBytes: positive, chunkBytes: positive, totalBytes: positive });
export type ChunkLimits = Readonly<z.infer<typeof chunkLimitsSchema>>;
const headerFields = { streamId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/),
  chunks: positive, totalBytes: count, sha256: z.string().regex(/^[a-f0-9]{64}$/) };
// Pad bits must be zero too, so each byte sequence has exactly one spelling.
const base64 = z.string().regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/][AQgw]==|[A-Za-z0-9+/]{2}[AEIMQUYcgkosw048]=)?$/);
export const chunkHeaderSchema = z.strictObject(headerFields).refine(value => value.totalBytes === 0
  ? value.chunks === 1 : value.chunks <= value.totalBytes);
export const chunkSchema = z.strictObject({ ...headerFields, chunk: count, base64 }).refine(value =>
  chunkHeaderSchema.safeParse(valueWithoutChunk(value)).success && value.chunk < value.chunks);
export type ChunkHeader = Readonly<z.infer<typeof chunkHeaderSchema>>;
export type Chunk = Readonly<z.infer<typeof chunkSchema>>;

function valueWithoutChunk(value: ChunkHeader): ChunkHeader {
  return { streamId: value.streamId, chunks: value.chunks, totalBytes: value.totalBytes, sha256: value.sha256 };
}

/** Profiles share byte rules; envelope owners separately check correlation and stream order. */
export function boundedChunkSchemas(input: ChunkLimits) {
  const limits = chunkLimitsSchema.parse(input);
  const header = chunkHeaderSchema.refine(value => value.totalBytes <= limits.totalBytes
    && Math.ceil(value.totalBytes / limits.chunkBytes) <= value.chunks);
  const chunk = chunkSchema.refine(value => {
    const decoded = value.base64.length / 4 * 3 - (value.base64.endsWith("==") ? 2 : value.base64.endsWith("=") ? 1 : 0);
    return header.safeParse(valueWithoutChunk(value)).success && decoded <= limits.chunkBytes
      && decoded <= value.totalBytes && (value.totalBytes === 0 ? decoded === 0 : decoded > 0)
      && new TextEncoder().encode(JSON.stringify(value)).byteLength <= limits.frameBytes;
  });
  return { header, chunk };
}

export interface BoundedChunkReader {
  accept(chunk: unknown): Uint8Array | undefined;
  close(): void;
}
export type SplitBoundedBytes = (bytes: Uint8Array, streamId: string, limits: ChunkLimits) => readonly Chunk[];
export type CreateBoundedChunkReader = (header: ChunkHeader, limits: ChunkLimits) => BoundedChunkReader;
// Runtime exports are added by the shared byte implementation, using these exact signatures.

function frameOverhead(header: ChunkHeader, chunk: number): number {
  return Buffer.byteLength(JSON.stringify({ ...header, chunk, base64: "" }));
}

function chunkCapacity(header: ChunkHeader, chunk: number, limits: ChunkLimits): number {
  return Math.min(limits.chunkBytes, Math.max(0, Math.floor((limits.frameBytes - frameOverhead(header, chunk)) / 4) * 3));
}

function requiredEnd(header: ChunkHeader, next: number, bytes: number, limits: ChunkLimits): number {
  if (bytes === 0) return next;
  // Index widths change frame capacity. Count equal-width groups without walking an untrusted chunk count.
  for (let end = 10;; end *= 10) {
    if (end <= next) continue;
    const capacity = chunkCapacity(header, next, limits);
    if (capacity === 0) return Infinity;
    const chunks = Math.ceil(bytes / capacity);
    if (chunks <= end - next) return next + chunks;
    bytes -= capacity * (end - next);
    next = end;
  }
}

function fitsRemainder(header: ChunkHeader, next: number, bytes: number, limits: ChunkLimits): boolean {
  const remaining = header.chunks - next;
  if (remaining === 0) return bytes === 0;
  if (header.totalBytes === 0) return frameOverhead(header, 0) <= limits.frameBytes;
  return bytes >= remaining && chunkCapacity(header, header.chunks - 1, limits) > 0
    && requiredEnd(header, next, bytes, limits) <= header.chunks;
}

export const splitBoundedBytes: SplitBoundedBytes = (bytes, streamId, input) => {
  const limits = chunkLimitsSchema.parse(input);
  if (bytes.byteLength > limits.totalBytes) throw new Error("Invalid bounded byte stream");
  const header = chunkHeaderSchema.parse({ streamId, totalBytes: bytes.byteLength,
    chunks: Math.max(1, Math.ceil(bytes.byteLength / limits.chunkBytes)), sha256: "0".repeat(64) });
  for (;;) {
    const chunks = bytes.byteLength === 0 ? 1 : requiredEnd(header, 0, bytes.byteLength, limits);
    if (!Number.isSafeInteger(chunks) || (bytes.byteLength === 0 && frameOverhead(header, 0) > limits.frameBytes)) {
      throw new Error("Invalid bounded byte stream");
    }
    if (chunks === header.chunks) break;
    header.chunks = chunks;
  }
  header.sha256 = createHash("sha256").update(bytes).digest("hex");
  const result: Chunk[] = [];
  const source = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let chunk = 0, offset = 0; chunk < header.chunks; chunk++) {
    const end = offset + Math.min(chunkCapacity(header, chunk, limits), bytes.byteLength - offset);
    result.push({ ...header, chunk, base64: source.subarray(offset, end).toString("base64") });
    offset = end;
  }
  return result;
};

export const createBoundedChunkReader: CreateBoundedChunkReader = (input, profile) => {
  const limits = chunkLimitsSchema.parse(profile);
  const schemas = boundedChunkSchemas(limits);
  const header = schemas.header.parse(input);
  if (!fitsRemainder(header, 0, header.totalBytes, limits)) throw new Error("Invalid bounded byte stream");
  let buffer: Uint8Array | undefined;
  let next = 0;
  let offset = 0;
  let closed = false;
  function close() {
    closed = true;
    buffer?.fill(0);
    buffer = undefined;
  }
  return {
    accept(value) {
      try {
        if (closed) throw new Error();
        const chunk = schemas.chunk.parse(value);
        if (chunk.chunk !== next || chunk.streamId !== header.streamId || chunk.chunks !== header.chunks
          || chunk.totalBytes !== header.totalBytes || chunk.sha256 !== header.sha256) throw new Error();
        const length = Buffer.byteLength(chunk.base64, "base64");
        const remaining = header.totalBytes - offset;
        if (length > remaining || !fitsRemainder(header, next + 1, remaining - length, limits)) throw new Error();
        buffer ??= Buffer.alloc(header.totalBytes);
        buffer.set(Buffer.from(chunk.base64, "base64"), offset);
        offset += length;
        next++;
        if (next !== header.chunks) return undefined;
        if (createHash("sha256").update(buffer).digest("hex") !== header.sha256) throw new Error();
        const result = buffer;
        buffer = undefined;
        closed = true;
        return result;
      } catch {
        close();
        throw new Error("Invalid bounded byte stream");
      }
    },
    close,
  };
};
