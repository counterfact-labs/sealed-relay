import { CallRefusalError } from "../packages/core/src/contracts/call-refusal";
import { randomUUID } from "node:crypto";
import { createModelCallIdentities } from "../packages/core/src/contracts/model-call-identity";
import { analysisFailure } from "../packages/core/src/contracts/relay-analysis";
import { executionRequest } from "../packages/core/src/contracts/execution-request";
import type { ModelExecutor } from "../packages/core/src/llm/execution";
import type { EngineProcessPeer } from "./engine-process-peer";

/** Only descriptions cross this socket. The public host owns reads, credentials and paid attempts. */
export function createChildPorts(peer: Pick<EngineProcessPeer, "request">) {
  const identities = createModelCallIdentities({ mintId: randomUUID });
  async function callback(message: Parameters<EngineProcessPeer["request"]>[0]) {
    const reply = await peer.request(message);
    if (reply.type === "refused") {
      if (reply.operation === "model" && reply.code === "reservation" && reply.refusalReason) throw new CallRefusalError(reply.refusalReason);
      throw analysisFailure(reply.code);
    }
    if (reply.type !== "reply" || reply.operation !== message.type) throw analysisFailure("unavailable");
    return reply;
  }
  const model = (retry: number): ModelExecutor => ({ settleStartedOnError: true, withRetry: model,
    async execute(request, options = {}) {
      options.signal?.throwIfAborted();
      const snapshot = executionRequest.parse(request);
      const logicalCallId = identities.resolve({ snapshot, originalKey: request, retry });
      options.onSend?.(Buffer.byteLength(JSON.stringify(snapshot.inputs)));
      options.onCallIdentity?.(logicalCallId, retry);
      const reply = await callback({ type: "model", logicalCallId, request: snapshot, retry });
      options.signal?.throwIfAborted();
      if (reply.operation !== "model") throw analysisFailure("unavailable");
      return reply.answer;
    },
  });
  return {
    async list(cursor: string | null) {
      const reply = await callback({ type: "list", cursor });
      if (reply.operation !== "list") throw analysisFailure("unavailable");
      return { ...reply.manifest, entriesVisited: reply.manifest.entriesVisited ?? reply.manifest.files.length, truncated: reply.manifest.truncated ?? false };
    },
    async read(files: Parameters<import("../packages/core/src/stages/relay-preparation").RelayPreparationPorts["read"]>[0]) {
      const reply = await callback({ type: "read", files: [...files] });
      if (reply.operation !== "read") throw analysisFailure("unavailable");
      return reply.files;
    },
    async elapsedMs() {
      const reply = await callback({ type: "clock" });
      if (reply.operation !== "clock") throw analysisFailure("unavailable");
      return reply.elapsedMs;
    },
    model: model(0),
  };
}
