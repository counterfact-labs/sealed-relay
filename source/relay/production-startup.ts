import Anthropic from "@anthropic-ai/sdk";
import { createPublicKey, type KeyObject } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Server } from "node:https";
import { sealedBundle, RELAY_HEALTH_VERSION } from "../contract/messages.ts";
import { openBundle } from "../bundle/seal/open.ts";
import type { InstructionRegistry } from "../bundle/seal/serialise.ts";
import { verifyWorkloadEvidence } from "../gatekeeper/production-attestation.ts";
import { createConfidentialSpaceClient } from "./confidential-space.ts";
import { createHealthHandler } from "./health.ts";
import { filesystemEvidence } from "../contract/runtime-filesystem.ts";
import { measureRuntimeFilesystem } from "./runtime-filesystem.ts";
import { createWorkloadKms } from "./kms.ts";
import { checkRuntimeEnvironment } from "../contract/runtime-environment.ts";
import { createRelayServer, type ServerOptions } from "./server.ts";
import { compiledBillingEndpoint, validateProductionRelease, withProductionStartupConfig } from "./production-config.ts";
import type { Runtime } from "./production-runtime-types.ts";
import type { ProductionCallInput } from "./production-call-runtime.ts";
import { createRelayClock, type RelayClock } from "./clock.ts";
import { createAttestationTimeSource } from "./attestation-time.ts";
import { installProductionFailureBoundary, productionProviderLogging, reportProductionStartupFailure } from "./content-boundary.ts";
import { createProviderFetch } from "./model-request.ts";
import { generateTlsCredentials } from "./tls.ts";
import { createTlsIdentity } from "./tls-identity.ts";
import { createProductionReservations } from "./production-reservations.ts";

export type ProductionConfig = ReturnType<typeof withProductionStartupConfig>;
type ProductionServer = { close(done?: () => void): unknown };
export type StartupDependencies = {
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  measure?: typeof measureRuntimeFilesystem;
  readFile?: (path: string) => Promise<string>;
  createKms?: (config: ReturnType<typeof validateProductionRelease> & { now(): number }) => Pick<ReturnType<typeof createWorkloadKms>, "unwrapKey" | "decryptModelCredential">;
  launcher?: Pick<ReturnType<typeof createConfidentialSpaceClient>, "issueEvidence" | "channelEvidence"> &
    Partial<Pick<ReturnType<typeof createConfidentialSpaceClient>, "issueFederationToken">>;
  createProvider?: (options: ConstructorParameters<typeof Anthropic>[0]) => Anthropic;
  createServer?: (options: ServerOptions) => ProductionServer;
  listen?: (server: ProductionServer, port: number) => Promise<void>;
  reservations?: Pick<ReturnType<typeof createProductionReservations>, "send">;
  exit?: (code: number) => void;
};
type StartupResource = { checkReady(): void; close(): void | Promise<void> };
export type StartupComposition<Resource extends StartupResource | undefined> = {
  validate(config: ReturnType<typeof validateProductionRelease>): void;
  validateRegistry?(registry: InstructionRegistry): void;
  load(config: ReturnType<typeof validateProductionRelease>, ports: {
    read(path: string): Promise<string>; verificationKey: KeyObject; unwrapKey(wrapped: string): Promise<Uint8Array>;
  }): Promise<Resource>;
  createRuntime(input: ProductionCallInput, resource: Resource, lifecycle: { markUnhealthy(): void }): Promise<Runtime>;
};

const listen = (server: ProductionServer, port: number) => new Promise<void>((done, reject) => {
  const https = server as Server;
  https.once("error", reject);
  https.listen(port, "0.0.0.0", () => { https.off("error", reject); done(); });
});

/** Construction is injected by offline tests or reviewed composition; the executable has no injection switches. */
export function createStartup<Resource extends StartupResource | undefined>(input: ProductionConfig, dependencies: StartupDependencies, composition: StartupComposition<Resource>) {
  let ready = false, started = false, closed = false, unhealthy = false, server: ProductionServer | undefined;
  let runtime: Runtime | undefined;
  let clock: RelayClock | undefined;
  let resource: Resource | undefined;
  let tlsIdentity: ReturnType<typeof createTlsIdentity> | undefined;
  let closing: Promise<void> | undefined;
  let cleanup = Promise.resolve();
  const markUnhealthy = () => { unhealthy = true; ready = false; };
  const isReady = () => {
    if (!ready || closed || unhealthy || !clock?.isHealthy()) return false;
    try { resource?.checkReady(); return true; } catch { return false; }
  };
  function dispose() {
    const owned = { server, clock, runtime, resource };
    tlsIdentity?.close(); tlsIdentity = undefined;
    server = undefined; clock = undefined; runtime = undefined; resource = undefined;
    cleanup = cleanup.then(async () => {
      try {
        try { await owned.server?.close(); }
        finally {
          try { await owned.runtime?.close?.(); }
          finally { try { await owned.resource?.close(); } finally { owned.clock?.close(); } }
        }
      } catch { /* All owners are disposed even when one cleanup refuses. */ }
    });
    return cleanup;
  }
  function close() {
    closed = true; ready = false;
    // Each acquisition checks closed and disposes late resources in runStart's catch.
    return closing ??= dispose();
  }
  async function retire() {
    markUnhealthy();
    const serving = server, active = runtime;
    server = undefined;
    // Stop new connections immediately; existing requests retain their billing owners while draining.
    const stopped = new Promise<void>(resolve => {
      if (!serving) { resolve(); return; }
      try { serving.close(resolve); } catch { resolve(); }
    });
    async function bounded(work: () => void | Promise<unknown>, ms: number) {
      let timer: NodeJS.Timeout | undefined;
      try {
        return await Promise.race([Promise.resolve().then(work).then(() => true), new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), ms); })]);
      } catch { return false; }
      finally { clearTimeout(timer); }
    }
    const draining = Promise.resolve().then(() => active?.drain?.());
    if (!await bounded(() => Promise.all([stopped, draining]), 20_000)) {
      try { active?.cancelActive?.(); } catch { /* Receipt flushing must still get its own time. */ }
      // Aborted provider attempts create usage reports asynchronously; let accounting catch up before flushing.
      await bounded(() => draining, 5000);
    }
    // Reserve separate time for receipts even if a provider or connection never finishes.
    await bounded(() => active?.flushReceipts?.(), 5000);
    await bounded(close, 5000);
    (dependencies.exit ?? process.exit)(0);
  }
  async function runStart() {
    try {
      if (started || closed || unhealthy) throw new Error();
      started = true;
      checkRuntimeEnvironment(dependencies.env ?? process.env);
      const { bundlePath, enginePath, modelCredentialPath, providerAddress, billingEndpoint, port, ...release } = input;
      const config = validateProductionRelease(release);
      if (config.billingEndpoint !== compiledBillingEndpoint()) throw new Error();
      composition.validate(config);
      if (bundlePath !== config.bundlePath || enginePath !== config.enginePath || modelCredentialPath !== config.modelCredentialPath ||
        providerAddress !== config.providerAddress || billingEndpoint !== config.billingEndpoint || port !== config.port) throw new Error();
      filesystemEvidence.parse(await (dependencies.measure ?? measureRuntimeFilesystem)());
      const verificationKey = createPublicKey(config.releasePublicKey);
      const read = dependencies.readFile ?? (path => readFile(path, "utf8"));
      const bundle = sealedBundle.parse(JSON.parse(await read(config.bundlePath)));
      if (bundle.version !== config.bundleVersion) throw new Error();
      // The canonical opener authenticates signature and compatibility before invoking unwrapKey.
      // Delay KMS construction until that boundary, so invalid releases never contact the launcher.
      let kms: ReturnType<NonNullable<StartupDependencies["createKms"]>> | undefined;
      const launcher = dependencies.launcher ?? createConfidentialSpaceClient();
      if (config.stagingEvidenceRecipient && !launcher.issueFederationToken) throw new Error();
      const wallNow = dependencies.now ? () => dependencies.now!() * 1000 : Date.now;
      const nowSeconds = () => Math.floor(clock!.now() / 1000);
      const getKms = async () => {
        clock ??= await createRelayClock({ env: dependencies.env ?? process.env, wallNow,
          source: createAttestationTimeSource({ workloadPolicy: config.workloadPolicy, wallNow,
            issueEvidence: binding => launcher.issueEvidence(binding) }) });
        if (closed) { clock.close(); throw new Error(); }
        return kms ??= (dependencies.createKms ?? createWorkloadKms)({ ...config, now: nowSeconds });
      };
      let dataKey: Uint8Array | undefined;
      let registry: InstructionRegistry;
      try {
        registry = await openBundle(bundle, { relayVersion: config.relayVersion, verificationKey,
          keyService: { wrapKey: async () => { throw new Error(); },
            unwrapKey: async wrapped => dataKey = await (await getKms()).unwrapKey(wrapped) } });
      } finally { dataKey?.fill(0); }
      if (closed) throw new Error();
      composition.validateRegistry?.(registry);
      resource = await composition.load(config, { read, verificationKey,
        unwrapKey: async wrapped => (await getKms()).unwrapKey(wrapped) });
      if (closed) throw new Error();
      resource?.checkReady();
      const credential = await (await getKms()).decryptModelCredential((await read(config.modelCredentialPath)).trim());
      if (closed) throw new Error();
      checkRuntimeEnvironment(dependencies.env ?? process.env);
      const providerFetch = createProviderFetch(config.providerAddress, (input, init) => globalThis.fetch(input, init));
      const constrainedFetch: typeof fetch = async (input, init) => {
        checkRuntimeEnvironment(dependencies.env ?? process.env);
        return providerFetch(input, init);
      };
      const modelClient = (dependencies.createProvider ?? (options => new Anthropic(options)))({
        apiKey: credential, authToken: null, webhookKey: null, baseURL: config.providerAddress,
        ...productionProviderLogging, maxRetries: 0,
        fetchOptions: { redirect: "error" },
        fetch: constrainedFetch,
      });
      runtime = await composition.createRuntime({ registry, modelClient, providerFetch: constrainedFetch, billingEndpoint: config.billingEndpoint, clock }, resource, { markUnhealthy });
      if (closed) throw new Error();
      await runtime.checkPolicy();
      if (closed) throw new Error();
      if (config.stagingNativeAcceptance && !runtime.stagingAcceptance) throw new Error();
      const tls = generateTlsCredentials({ names: config.tlsNames, now: clock!.now });
      const reservations = dependencies.reservations ?? createProductionReservations({ evidence: binding => launcher.issueEvidence(binding) });
      tlsIdentity = createTlsIdentity({ names: config.tlsNames, certificate: tls.cert, workloadPolicy: config.workloadPolicy,
        now: clock!.now, issueEvidence: binding => launcher.issueEvidence(binding), publish: action => reservations.send(action),
        retire() { void retire(); } });
      await tlsIdentity.start();
      if (closed) throw new Error();
      const health = createHealthHandler({
        now: clock!.now,
        ...(config.stagingEvidenceRecipient ? { staging: { recipient: config.stagingEvidenceRecipient, tokenAudience: config.tokenAudience,
          ...(config.stagingNativeAcceptance ? { nativeReport: runtime.stagingAcceptance, nativePolicySha256: config.stagingNativePolicySha256 } : {}),
          issueFederationToken: (binding: Parameters<typeof launcher.issueEvidence>[0]) => launcher.issueFederationToken!(binding) } } : {}),
        release: { releaseId: config.releaseId, relayVersion: config.relayVersion,
          bundleVersion: config.bundleVersion, workloadPolicySha256: config.workloadPolicySha256 },
        measure: dependencies.measure ?? measureRuntimeFilesystem,
        evidence: {
          issueEvidence: binding => launcher.issueEvidence(binding),
          verifyEvidence: async (token, binding) => { await verifyWorkloadEvidence(token, binding, config.workloadPolicy, nowSeconds()); },
        },
      });
      server = (dependencies.createServer ?? createRelayServer)({
        tls,
        now: clock!.now,
        // The console has acknowledged this exact leaf before any listener can serve it.
        production: { channelEvidence: binding => launcher.channelEvidence(binding),
          execute: runtime.execute, reportDelivery: runtime.reportDelivery, reportUndelivered: runtime.reportUndelivered,
          workloadPolicy: config.workloadPolicy, now: () => clock!.now() / 1000,
          ...(runtime.disabledProbeReceipts ? { disabledProbeReceipts: async value => {
            if (!isReady()) throw new Error();
            return runtime!.disabledProbeReceipts!(value);
          } } : {}),
          ...(runtime.captureDispatch ? { captureDispatch: runtime.captureDispatch } : {}),
          ...(runtime.analysis ? { analysis: { schemas: runtime.analysis.schemas, create(binding) {
            if (!isReady()) throw new Error("Confined analysis unavailable");
            return runtime!.analysis!.create(binding);
          } } } : {}) },
        health: async (input, exporter) => {
          const unavailable = { version: RELAY_HEALTH_VERSION, ok: false, code: "unavailable" } as const;
          if (!isReady() || !tlsIdentity?.ready()) return unavailable;
          const response = await health(input, exporter);
          return isReady() && tlsIdentity?.ready() ? response : unavailable;
        },
      });
      await (dependencies.listen ?? listen)(server, config.port);
      if (closed || unhealthy) throw new Error();
      resource?.checkReady();
      ready = true;
    } catch {
      closed = true; ready = false;
      await dispose();
      throw new Error("Production relay startup failed");
    }
  }
  return { start() {
    if (started || closed || unhealthy) {
      closed = true; ready = false;
      return dispose().then(() => { throw new Error("Production relay startup failed"); });
    }
    return runStart();
  }, close, markUnhealthy, ready: isReady };
}

export async function runProductionStartup(startup: { start(): Promise<void> }): Promise<number> {
  let startupComplete = false;
  const dispose = installProductionFailureBoundary(() => startupComplete);
  try {
    await startup.start();
    startupComplete = true;
    return 0;
  } catch {
    dispose();
    reportProductionStartupFailure();
    return 1;
  }
}
