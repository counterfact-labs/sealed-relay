import { isDeepStrictEqual } from "node:util";
import { readParallelPassSettings } from "../packages/core/src/parallel-pass-settings";
import type { BoundedChunkReader, Chunk, ChunkHeader, CreateBoundedChunkReader } from "../packages/core/src/contracts/bounded-chunks";
import { engineProcessSchemas } from "../packages/core/src/contracts/engine-process";
import type { EngineFromChild, EngineToChild } from "../packages/core/src/contracts/engine-process";
import { decodeEngineJson, EngineProtocolError } from "./engine-protocol";

const modelSlotLimit = readParallelPassSettings({}, { forLocal: true }).concurrency;
const requestOperations = ["prepare", "run", "list", "read", "model", "clock"] as const;
export type ProcessOwners = Parameters<typeof engineProcessSchemas>[0];
export type ProcessMessage = EngineFromChild<unknown, unknown> | EngineToChild<unknown, unknown>;
export type ProcessDirection = "toChild" | "fromChild";
export type ProcessRequest = Extract<ProcessMessage, { type: typeof requestOperations[number] }>;
type Operation = ProcessRequest["type"];
type ModelCall = { retry: number; inFlight: boolean };
type SentChunks = { header: ChunkHeader; next: number };
type Pending = { operation: Operation; reader?: BoundedChunkReader; sent?: SentChunks; preparedReady?: boolean; call?: ModelCall };
type Load = { requestId: number; header: ChunkHeader; reader?: BoundedChunkReader; sent?: SentChunks;
  bytes?: Uint8Array; complete?: boolean; ended?: boolean };
export type ProcessEvent = { message: ProcessMessage; bytes?: Uint8Array };

export function isProcessRequest(message: ProcessMessage): message is ProcessRequest {
  return requestOperations.some(operation => operation === message.type);
}

/** Owns process state only; schemas and decoded-byte handling keep their existing owners. */
export class EngineProcessState {
  readonly schemas: ReturnType<typeof engineProcessSchemas>;
  private phase: "loading" | "ready" | "preparing" | "prepared" | "running" | "done" | "closed" = "loading";
  private readonly loads = new Map<string, Load>();
  private identity: unknown;
  private imports: string[] | undefined;
  private initializationId: number | undefined;
  private readonly high = { toChild: 0, fromChild: 0 };
  private readonly pending = { toChild: new Map<number, Pending>(), fromChild: new Map<number, Pending>() };
  private readonly modelCalls = new Map<string, ModelCall>();

  constructor(readonly owners: ProcessOwners, private readonly reader: CreateBoundedChunkReader, private readonly outgoing: ProcessDirection) {
    try { this.schemas = engineProcessSchemas(owners); }
    catch { throw new EngineProtocolError(); }
  }

  available(operation: Operation): boolean {
    const pending = [...this.pending.fromChild.values()];
    if (operation === "model") return pending.filter(item => item.operation === "model").length < modelSlotLimit;
    if (operation === "read" || operation === "list") return !pending.some(item => item.operation === "read" || item.operation === "list");
    if (operation === "clock") return !pending.some(item => item.operation === "clock");
    return this.pending.toChild.size === 0;
  }

  accept(direction: ProcessDirection, value: unknown): ProcessEvent | undefined {
    try {
      if (this.phase === "closed") throw new EngineProtocolError();
      const message = this.schemas[direction].parse(value);
      return this.consume(direction, message);
    } catch {
      this.close();
      throw new EngineProtocolError();
    }
  }

  private consume(direction: ProcessDirection, message: ProcessMessage): ProcessEvent | undefined {
    const require = (condition: unknown) => { if (!condition) throw new EngineProtocolError(); };
    if (message.type === "load_begin") {
      require(this.phase === "loading" && !this.loads.has(message.stream));
      require(message.stream === ["program", "instructions", "answerFormats"][this.loads.size] && [...this.loads.values()].every(load => load.ended));
      if (this.initializationId === undefined) {
        this.nextId(direction, message.requestId); this.initializationId = message.requestId;
      } else require(message.requestId === this.initializationId);
      if (this.imports) require(isDeepStrictEqual(this.identity, message.identity) && isDeepStrictEqual(this.imports, message.imports));
      else { this.identity = message.identity; this.imports = message.imports; }
      this.loads.set(message.stream, { requestId: message.requestId, header: message.header,
        ...(direction === this.outgoing ? { sent: { header: message.header, next: 0 } }
          : { reader: this.reader(message.header, this.owners.initialization[message.stream]) }) });
    } else if (message.type === "load_chunk" || message.type === "load_end") {
      const load = this.loads.get(message.stream);
      require(this.phase === "loading" && load && !load.ended && load.requestId === message.requestId);
      if (!load) throw new EngineProtocolError();
      if (message.type === "load_chunk") {
        require(!load.complete);
        if (load.sent) load.complete = acceptSentChunk(load.sent, byteChunk(message));
        else { load.bytes = load.reader!.accept(byteChunk(message)); load.complete = load.bytes !== undefined; }
        return undefined;
      }
      require(load.complete && load.header.streamId === message.streamId);
      load.ended = true; load.reader?.close(); load.sent = undefined;
      const bytes = load.bytes; load.bytes = undefined;
      return { message, bytes };
    } else if (message.type === "ready") {
      require(this.phase === "loading" && this.loads.size === 3 && [...this.loads.values()].every(load => load.ended));
      this.phase = "ready";
    } else if (message.type === "prepare" || message.type === "run") {
      require(this.phase === (message.type === "prepare" ? "ready" : "prepared"));
      this.nextId(direction, message.requestId);
      this.pending[direction].set(message.requestId, { operation: message.type });
      this.phase = message.type === "prepare" ? "preparing" : "running";
    } else if (isProcessRequest(message)) {
      require(this.phase === "preparing" || this.phase === "running");
      require(message.type !== "model" || this.phase === "running");
      require(this.available(message.type));
      let call: ModelCall | undefined;
      if (message.type === "model") {
        const previous = this.modelCalls.get(message.logicalCallId);
        require(!previous?.inFlight && message.retry === (previous ? previous.retry + 1 : 0));
        call = { retry: message.retry, inFlight: true };
        this.modelCalls.set(message.logicalCallId, call);
      }
      this.nextId(direction, message.requestId);
      this.pending[direction].set(message.requestId, { operation: message.type, call });
    } else if (message.type === "progress") {
      require(this.phase === "preparing" || this.phase === "running");
    } else {
      const requests = this.pending[direction === "toChild" ? "fromChild" : "toChild"];
      const pending = requests.get(message.requestId);
      const operation = message.type === "prepared" ? "prepare" : message.type === "result" ? "run" : message.operation;
      require(pending && pending.operation === operation);
      if (!pending) throw new EngineProtocolError();
      if (message.type === "result_chunk") {
        const chunk = byteChunk(message);
        if (direction === this.outgoing) {
          pending.sent ??= { header: chunkHeader(chunk), next: 0 };
          if (!acceptSentChunk(pending.sent, chunk)) return undefined;
          require(operation !== "prepare" || pending.preparedReady !== undefined);
          pending.sent = undefined;
        } else {
          pending.reader ??= this.reader(chunkHeader(chunk), this.limits(message.operation));
          const bytes = pending.reader.accept(chunk);
          if (bytes === undefined) return undefined;
          pending.reader.close(); pending.reader = undefined;
          const reply = this.response(operation, decodeEngineJson(bytes));
          require("requestId" in reply && reply.requestId === message.requestId);
          return this.consume(direction, reply);
        }
      }
      require(!pending.reader && !pending.sent);
      if (message.type !== "refused" && message.type !== "result_chunk" && operation !== "clock") {
        require(Buffer.byteLength(JSON.stringify(message)) <= this.limits(operation).totalBytes);
      }
      requests.delete(message.requestId);
      if (pending.call) pending.call.inFlight = false;
      if (operation === "prepare" || operation === "run") {
        require(this.pending.fromChild.size === 0);
        const ready = message.type === "prepared" ? message.prepared.kind === "ready"
          : message.type === "result_chunk" && pending.preparedReady;
        this.phase = ready ? "prepared" : "done";
      }
    }
    return { message };
  }

  limits(operation: Exclude<Operation, "clock">) {
    return operation === "run" ? this.owners.resultChunks : this.owners.replyChunks[operation];
  }

  response(operation: Operation, value: unknown): ProcessMessage {
    const schema = operation === "prepare" ? this.schemas.prepared : operation === "run" ? this.schemas.result : this.schemas.reply;
    const parsed = this.schemas.refused.safeParse(value);
    const message = parsed.success ? parsed.data : schema.parse(value);
    if ("operation" in message && message.operation !== operation) throw new EngineProtocolError();
    return message;
  }

  outgoingReply(request: ProcessRequest, value: unknown): ProcessMessage {
    const message = this.response(request.type, value);
    const requests = this.pending[this.outgoing === "toChild" ? "fromChild" : "toChild"];
    const pending = requests.get(request.requestId);
    if (!("requestId" in message) || message.requestId !== request.requestId || pending?.operation !== request.type) throw new EngineProtocolError();
    // A chunked preparation needs only this outcome bit after its validated bytes are sent.
    if (message.type === "prepared") pending.preparedReady = message.prepared.kind === "ready";
    return message;
  }

  private nextId(direction: ProcessDirection, id: number) {
    if (id <= this.high[direction]) throw new EngineProtocolError();
    this.high[direction] = id;
  }

  close(): void {
    if (this.phase === "closed") return;
    this.phase = "closed";
    for (const load of this.loads.values()) if (!load.ended) load.reader?.close();
    this.loads.clear(); this.identity = undefined; this.imports = undefined;
    this.modelCalls.clear();
    for (const requests of Object.values(this.pending)) {
      for (const pending of requests.values()) pending.reader?.close();
      requests.clear();
    }
  }
}

function acceptSentChunk(sent: SentChunks, chunk: Chunk): boolean {
  if (!isDeepStrictEqual(sent.header, chunkHeader(chunk)) || chunk.chunk !== sent.next) throw new EngineProtocolError();
  return ++sent.next === sent.header.chunks;
}

function chunkHeader(chunk: Chunk): ChunkHeader {
  const { streamId, chunks, totalBytes, sha256 } = chunk;
  return { streamId, chunks, totalBytes, sha256 };
}
function byteChunk(message: Extract<ProcessMessage, { type: "load_chunk" | "result_chunk" }>): Chunk {
  const { streamId, chunks, totalBytes, sha256, chunk, base64 } = message;
  return { streamId, chunks, totalBytes, sha256, chunk, base64 };
}
