import { closeSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Socket } from "node:net";
import type { Duplex } from "node:stream";
import { validateEngineProgram } from "../bundle/seal/engine";
import { analysisFailureCode } from "../packages/core/src/contracts/relay-analysis";
import type { ConfinedSession, EngineInitializationLimits } from "../packages/core/src/contracts/engine-process";
import { createChildPorts } from "./analysis-child-ports";
import { linkChildModule, type LoadedChildModule } from "./child-module";
import { ENGINE_CHANNEL_ADDON_PATH, ENGINE_CONTROL_FD } from "./engine-control";
import { EngineProcessPeer } from "./engine-process-peer";
import { processOwners, processChunks, engineInstructions, engineAnswerFormats } from "./engine-process-profile";
import { decodeEngineJson } from "./engine-protocol";

type Native = { memfd(source: string): number; harden(): void };
type Options = { channel?: Duplex; native?: Native };

/** Public dependencies link before hardening; private evaluation only happens after it succeeds. */
export async function startAnalysisChild(options: Options = {}): Promise<void> {
  const channel = options.channel ?? new Socket({ fd: ENGINE_CONTROL_FD, readable: true, writable: true });
  channel.on("error", () => {});
  const ended = Promise.withResolvers<void>();
  channel.once("close", () => ended.resolve());
  const streams: Partial<Record<keyof EngineInitializationLimits, Uint8Array>> = {};
  let metadata: { identity: unknown; imports: string[] } | undefined;
  let module: LoadedChildModule | undefined, session: ConfinedSession | undefined;
  let loading: Promise<void> | undefined;
  let peer: EngineProcessPeer | undefined;
  const clear = () => { for (const bytes of Object.values(streams)) bytes.fill(0); for (const key of Object.keys(streams)) delete streams[key as keyof typeof streams]; };
  try {
    const native = options.native ?? createRequire(import.meta.url)(ENGINE_CHANNEL_ADDON_PATH) as Native;
    peer = new EngineProcessPeer({ role: "child", channel, owners: processOwners, chunks: processChunks,
      onEvent({ message, bytes }) {
        if (message.type === "load_begin") metadata ??= { identity: message.identity, imports: message.imports };
        if (message.type !== "load_end") return;
        if (!bytes || streams[message.stream]) throw new Error();
        streams[message.stream] = bytes;
        if (Object.keys(streams).length === 3) {
          loading = initialize(native);
          void loading.catch(() => peer?.close());
        }
      },
      async onRequest(message) {
        if (!session || message.type !== "prepare" && message.type !== "run") throw new Error();
        try {
          if (message.type === "prepare") {
            const { type: _type, requestId, ...input } = message;
            void _type;
            return { type: "prepared", requestId, prepared: await session.prepare(input) };
          }
          return { type: "result", requestId: message.requestId, report: await session.run({ findingsOnly: message.findingsOnly }) };
        } catch (error) {
          const code = analysisFailureCode.safeParse(error && typeof error === "object" && "code" in error ? error.code : undefined);
          return { type: "refused", requestId: message.requestId, operation: message.type, code: code.success ? code.data : "unavailable" };
        }
      },
    });
    async function initialize(native: Native) {
      try {
        const instructions = engineInstructions.parse(decodeEngineJson(streams.instructions!));
        const answerFormats = engineAnswerFormats.parse(decodeEngineJson(streams.answerFormats!));
        const program = validateEngineProgram({ ...metadata, program: new TextDecoder("utf-8", { fatal: true }).decode(streams.program) });
        const fd = native.memfd(program.program);
        let source: string;
        try { source = readFileSync(fd, "utf8"); } finally { closeSync(fd); }
        // Verify the bytes read from the sealed descriptor against the authenticated program identity too.
        const linked = await linkChildModule({ ...program, program: source });
        if (peer!.closed) throw new Error();
        clear(); metadata = undefined;
        native.harden();
        module = await linked.evaluate();
        if (peer!.closed) throw new Error();
        session = module.createEngineSession({ instructions, answerFormats, ports: createChildPorts(peer!) });
        await peer!.send({ type: "ready" });
      } finally { clear(); metadata = undefined; }
    }
    await ended.promise;
  } catch { channel.destroy(); }
  finally {
    peer?.close(); clear(); metadata = undefined;
    await loading?.catch(() => {});
    await session?.close().catch(() => {});
    session = undefined; module?.close(); module = undefined;
  }
}
