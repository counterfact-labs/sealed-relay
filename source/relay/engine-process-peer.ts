import type { Duplex } from "node:stream";
import type { CreateBoundedChunkReader, SplitBoundedBytes } from "../packages/core/src/contracts/bounded-chunks";
import { ENGINE_PROCESS_FRAME_BYTES } from "../packages/core/src/contracts/engine-process";
import { EngineProcessState, isProcessRequest, type ProcessOwners, type ProcessRequest, type ProcessMessage, type ProcessEvent } from "./engine-process-state";
import { EngineFrameDecoder, EngineProtocolError, encodeEngineFrame } from "./engine-protocol";
type RequestInput<T = ProcessRequest> = T extends ProcessRequest ? Omit<T, "requestId"> & { requestId?: undefined } : never;
type Options = { role: "host" | "child"; channel: Duplex; owners: ProcessOwners;
  chunks: { createBoundedChunkReader: CreateBoundedChunkReader; splitBoundedBytes: SplitBoundedBytes };
  onRequest(request: ProcessRequest, signal: AbortSignal): Promise<ProcessMessage>;
  onEvent?(event: ProcessEvent): void };

/** Drains frames continuously; operation handlers may await callbacks on this same socket. */
export class EngineProcessPeer {
  private readonly state: EngineProcessState;
  private readonly decoder: EngineFrameDecoder<EngineProcessState["schemas"]["toChild" | "fromChild"]>;
  private readonly abort = new AbortController();
  private readonly pending = new Map<number, { resolve(message: ProcessMessage): void; reject(error: Error): void }>();
  private lastId = 0;
  private wake!: () => void;
  private capacity = this.waiter();
  private stopped = false;
  get closed() { return this.stopped; }

  constructor(private readonly options: Options) {
    this.state = new EngineProcessState(options.owners, options.chunks.createBoundedChunkReader,
      options.role === "host" ? "toChild" : "fromChild");
    this.decoder = new EngineFrameDecoder(this.state.schemas[options.role === "host" ? "fromChild" : "toChild"]);
    options.channel.on("data", this.receive);
    options.channel.on("error", this.close);
    options.channel.on("close", this.close);
    options.channel.on("end", this.end);
  }

  async send(value: unknown): Promise<void> {
    try {
      if (this.closed) throw new EngineProtocolError();
      const direction = this.options.role === "host" ? "toChild" : "fromChild";
      const message = this.state.schemas[direction].parse(value);
      const frame = encodeEngineFrame(message, this.state.schemas[direction]);
      this.state.accept(direction, message);
      if (isProcessRequest(message) || message.type === "load_begin") this.lastId = message.requestId;
      this.notify();
      await new Promise<void>((resolve, reject) => {
        const fail = () => { reject(new EngineProtocolError()); };
        this.abort.signal.addEventListener("abort", fail, { once: true });
        this.options.channel.write(frame, error => {
          this.abort.signal.removeEventListener("abort", fail);
          if (error || this.closed) reject(new EngineProtocolError()); else resolve();
        });
      });
    } catch { this.close(); throw new EngineProtocolError(); }
  }

  async request(message: RequestInput): Promise<ProcessMessage> {
    while (!this.closed && !this.state.available(message.type)) await this.capacity;
    if (this.closed) throw new EngineProtocolError();
    const requestId = ++this.lastId;
    return new Promise<ProcessMessage>((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      void this.send({ ...message, requestId }).catch(() => this.close());
    });
  }

  private receive = (bytes: Uint8Array) => {
    try {
      for (const value of this.decoder.frames(bytes)) {
        const event = this.state.accept(this.options.role === "host" ? "fromChild" : "toChild", value);
        if (!event) continue;
        const { message } = event;
        this.notify();
        if (isProcessRequest(message)) {
          // Dispatch without awaiting so read/model/clock replies and control loss stay live.
          void this.handle(message);
        } else if (message.type === "reply" || message.type === "prepared" || message.type === "result" || message.type === "refused") {
          const pending = this.pending.get(message.requestId);
          if (!pending) throw new EngineProtocolError();
          this.pending.delete(message.requestId); pending.resolve(message);
        } else this.options.onEvent?.(event);
      }
    } catch { this.close(); }
  };

  private async handle(request: ProcessRequest) {
    try {
      const value = await this.options.onRequest(request, this.abort.signal);
      if (this.closed) return;
      const message = this.state.outgoingReply(request, value);
      const bytes = Buffer.from(JSON.stringify(message));
      if (request.type === "clock" || message.type === "refused") { await this.send(message); return; }
      const limits = this.state.limits(request.type);
      if (bytes.length > limits.totalBytes) throw new EngineProtocolError();
      const schema = this.options.role === "host" ? this.state.schemas.toChild : this.state.schemas.fromChild;
      if (schema.safeParse(message).success) { await this.send(message); return; }
      const envelope = { type: "result_chunk" as const, stream: "result" as const, operation: request.type, requestId: request.requestId };
      // The byte owner budgets its raw chunk object; the process adds these fields.
      const overhead = Buffer.byteLength(JSON.stringify(envelope)) - 1;
      const chunks = this.options.chunks.splitBoundedBytes(bytes, `reply-${request.requestId}`,
        { ...limits, frameBytes: Math.min(limits.frameBytes, ENGINE_PROCESS_FRAME_BYTES) - overhead });
      for (const chunk of chunks) await this.send({ ...chunk, ...envelope });
    } catch { this.close(); }
  }

  private waiter() { return new Promise<void>(resolve => { this.wake = resolve; }); }
  private notify() { const wake = this.wake; this.capacity = this.waiter(); wake(); }
  private end = () => { try { this.decoder.finish(); } catch { /* Closing rejects every unfinished exchange. */ } this.close(); };
  close = (): void => {
    if (this.closed) return;
    this.stopped = true;
    this.abort.abort(); this.state.close(); this.notify();
    for (const pending of this.pending.values()) pending.reject(new EngineProtocolError());
    this.pending.clear();
    this.options.channel.off("data", this.receive);
    this.options.channel.off("error", this.close);
    this.options.channel.off("close", this.close);
    this.options.channel.off("end", this.end);
    this.options.channel.destroy();
  };
}
