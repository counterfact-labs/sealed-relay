import type { AnalysisSession } from "@counterfact-labs/analysis-core/contracts/relay-analysis";
import type { RelayPlan } from "../contract/console";
import type { AnalysisChannelRuntime, AnalysisSessionBinding } from "./production-runtime-types";

/** Authentication belongs to the socket owner; both transports share analysis dispatch and cleanup. */
export function createAnalysisChannel(options: { runtime?: AnalysisChannelRuntime; binding(): AnalysisSessionBinding }) {
  let session: AnalysisSession<RelayPlan> | undefined;
  return {
    hasSession: () => !!session,
    async close() { await session?.close(); },
    async dispatch(path: string, input: unknown): Promise<{ status: number; body: unknown }> {
      const runtime = options.runtime;
      if (!runtime) throw new Error("Analysis unavailable");
      const binding = options.binding();
      let body: unknown;
      if (path === "/analysis/start") {
        if (session || binding.delivery.hasPending()) throw new Error("Invalid analysis exchange");
        session = runtime.create(binding);
        body = await session.start(runtime.schemas.start.parse(input));
      } else if (path === "/analysis/advance" && session) {
        body = await session.advance(runtime.schemas.advance.parse(input));
      } else if (path === "/analysis/cancel" && session) {
        const identity = runtime.schemas.cancel.parse(input);
        await session.cancel(identity);
        body = runtime.schemas.cancelled.parse({ ...identity, type: "cancelled" });
      } else throw new Error("Invalid analysis exchange");
      binding.valid();
      return { status: 200, body: runtime.schemas.response.parse(body) };
    },
  };
}
