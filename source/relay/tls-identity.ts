import { X509Certificate } from "node:crypto";
import { tlsIdentityAction, type TlsIdentityAction } from "../contract/messages.ts";
import { tlsIdentityBindingValue } from "../contract/tls-identity-binding-value.ts";
import { verifyWorkloadEvidence } from "../gatekeeper/production-attestation.ts";
import type { WorkloadPolicy } from "../gatekeeper/trust/policy.ts";

const refreshMs = 30 * 60_000;
const expiryMarginMs = 5 * 60_000;
const retirementMarginMs = 7 * 24 * 60 * 60_000;
const retryMs = [5000, 15_000, 60_000, 5 * 60_000];

/** This owner tracks only tokens whose certificate records the console has acknowledged. */
export function createTlsIdentity(options: { names: readonly string[]; certificate: string; workloadPolicy: WorkloadPolicy;
  issueEvidence(binding: { audience: string; nonces: string[] }): Promise<string>;
  publish(action: TlsIdentityAction): Promise<unknown>; now(): number; retire(): void }) {
  let retireAt: number;
  const names = [...options.names], certificate = options.certificate;
  try {
    const cert = new X509Certificate(certificate);
    retireAt = Date.parse(cert.validTo) - retirementMarginMs;
    if (Date.parse(cert.validFrom) > options.now() || retireAt <= options.now() || !names.length ||
      names.some(name => cert.checkHost(name, { subject: "never", wildcards: false }) !== name)) throw new Error();
  } catch { throw new Error("TLS identity unavailable"); }
  const binding = tlsIdentityBindingValue(certificate);
  let expiresAt = 0, closed = false, started = false, failures = 0;
  let refreshTimer: NodeJS.Timeout | undefined, retirementTimer: NodeJS.Timeout | undefined;
  const ready = () => !closed && options.now() < retireAt && expiresAt - options.now() > expiryMarginMs;
  function close() { closed = true; clearTimeout(refreshTimer); clearTimeout(retirementTimer); }
  function watchRetirement() {
    if (closed) return;
    const remaining = retireAt - options.now();
    if (remaining <= 0) { close(); options.retire(); return; }
    // Node clamps delays above 2^31 ms to one millisecond; recheck long lifetimes daily.
    retirementTimer = setTimeout(watchRetirement, Math.min(remaining, 24 * 60 * 60_000));
    retirementTimer.unref();
  }
  async function refresh() {
    clearTimeout(refreshTimer);
    try {
      if (closed || options.now() >= retireAt) throw new Error();
      const token = await options.issueEvidence(binding);
      const verified = await verifyWorkloadEvidence(token, binding, options.workloadPolicy, Math.floor(options.now() / 1000));
      const nextExpiry = verified.exp * 1000;
      if (closed || nextExpiry - options.now() <= expiryMarginMs) throw new Error();
      for (const hostname of names) {
        if (closed) throw new Error();
        await options.publish(tlsIdentityAction.parse({ action: "tls-identity", hostname, certificate, token }));
      }
      if (closed || nextExpiry - options.now() <= expiryMarginMs) throw new Error();
      expiresAt = nextExpiry;
      failures = 0;
    } catch {
      failures++;
      throw new Error("TLS identity unavailable");
    } finally {
      if (!closed) {
        const delay = failures ? retryMs[Math.min(failures, retryMs.length) - 1]
          : Math.min(refreshMs, expiresAt - options.now() - expiryMarginMs);
        refreshTimer = setTimeout(() => { void refresh().catch(() => {}); }, Math.max(1, delay));
        refreshTimer.unref();
      }
    }
  }
  return { ready, close, async start() {
    if (started || closed) throw new Error("TLS identity unavailable");
    started = true;
    watchRetirement();
    for (let attempt = 0; attempt < 3; attempt++) {
      try { await refresh(); return; }
      catch (error) { if (closed || attempt === 2) { close(); throw error; } }
    }
  } };
}
