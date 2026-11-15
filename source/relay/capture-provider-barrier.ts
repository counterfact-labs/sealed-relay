/** Acknowledged provider headers prove a send; local request creation cannot. */
export function createProviderBarrier(send: typeof fetch, observe: () => Promise<never>) {
  let claimed = false;
  return { async fetch(input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) {
    if (claimed) throw new Error("capture-dispatch");
    claimed = true;
    const url = new URL(input instanceof Request ? input.url : String(input));
    // The constrained transport owns the destination and method; counting cannot prove dispatch.
    if (url.pathname !== "/v1/messages") {
      throw new Error("capture-dispatch");
    }
    const response = await send(input, { ...init, redirect: "error" });
    try {
      if (!response.ok || response.redirected) throw new Error("capture-dispatch");
      return await observe();
    } finally { await response.body?.cancel().catch(() => {}); }
  } };
}
