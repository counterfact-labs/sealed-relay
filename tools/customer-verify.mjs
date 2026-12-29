// scripts/relay/public/customer-verify.mjs
import { readFile, writeFile } from "node:fs/promises";
import { createHash as createHash2, randomBytes } from "node:crypto";
import { request } from "node:https";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { isDeepStrictEqual } from "node:util";

// contract/health-binding-value.ts
import { createHash } from "node:crypto";

// packages/core/src/llm/stable-json.ts
function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (value !== null && typeof value === "object") {
    const obj = value;
    const out = {};
    for (const key of Object.keys(obj).sort()) {
      Object.defineProperty(out, key, { value: sorted(obj[key]), enumerable: true, writable: true, configurable: true });
    }
    return out;
  }
  return value;
}
function stableClone(value) {
  return sorted(value);
}
function stableStringify(value) {
  return JSON.stringify(stableClone(value));
}

// contract/relay-binding-constants.ts
var RELAY_HEALTH_AUDIENCE = "counterfact-relay-health";
var RELAY_TLS_EXPORTER_LABEL = "EXPORTER-counterfact-relay-v1";

// gatekeeper/attestation-error.ts
var AttestationError = class extends Error {
  name = "AttestationError";
};

// gatekeeper/channel-exporter.ts
function encodeChannelExporter(exportedKeyMaterial) {
  if (!(exportedKeyMaterial instanceof Uint8Array) || exportedKeyMaterial.byteLength !== 32) {
    throw new AttestationError("Invalid production attestation channel binding");
  }
  return Buffer.from(exportedKeyMaterial).toString("base64url");
}

// contract/health-binding-value.ts
function relayHealthBindingValue(input, exportedKeyMaterial) {
  const { challenge, bootId, facts } = input;
  const factsNonce = createHash("sha256").update(stableStringify(facts)).digest("hex");
  const nonces = [challenge, bootId, factsNonce];
  if (exportedKeyMaterial !== void 0) nonces.push(encodeChannelExporter(exportedKeyMaterial));
  return { audience: RELAY_HEALTH_AUDIENCE, nonces };
}

// transport/tls-exporter.ts
function relayExportedKeyMaterial(socket) {
  return socket.exportKeyingMaterial(32, RELAY_TLS_EXPORTER_LABEL, Buffer.alloc(0));
}

// gatekeeper/trust/cloud-destination.ts
var cloudDestination = Object.freeze({ project: "hosted-web-504419", region: "us-central1" });

// gatekeeper/trust/identity.ts
var oldRelayIdentity = Object.freeze({
  project: cloudDestination.project,
  projectNumber: "5721131928",
  region: cloudDestination.region,
  zone: "us-central1-a",
  vm: "relay-vm",
  stagingVm: "relay-staging-vm",
  runtime: "relay-runtime",
  pool: "relay-pool",
  provider: "relay-provider",
  ring: "relay-ring",
  bundleKey: "relay-bundle",
  modelKey: "relay-model"
});
var productionSubject = `https://www.googleapis.com/compute/v1/projects/${oldRelayIdentity.project}/zones/${oldRelayIdentity.zone}/instances/${oldRelayIdentity.vm}`;
var stagingSubject = `https://www.googleapis.com/compute/v1/projects/${oldRelayIdentity.project}/zones/${oldRelayIdentity.zone}/instances/${oldRelayIdentity.stagingVm}`;
var relaySubjects = Object.freeze({ production: productionSubject, staging: stagingSubject });

// scripts/relay/public/customer-verify.mjs
var sha = (b) => createHash2("sha256").update(b).digest("hex");
async function publicText(url) {
  const u = new URL(url);
  if (u.protocol !== "https:" || u.username || u.password) throw Error();
  const r = await fetch(u, { redirect: "error", signal: AbortSignal.timeout(3e4) });
  if (!r.ok) throw Error();
  const body = await r.text();
  if (body.length > 128 * 1024) throw Error();
  return body;
}
async function health(endpoint, challenge, policy, prepareRelayTls) {
  const identity = await prepareRelayTls(endpoint, policy);
  return new Promise((yes, no) => {
    const u = new URL("/health", endpoint);
    if (u.protocol !== "https:" || u.username || u.password) throw Error();
    let socket, exportedKeyMaterial;
    const req = request(u, {
      ...identity.options,
      method: "POST",
      ca: identity.options.ca,
      rejectUnauthorized: true,
      minVersion: "TLSv1.3",
      maxVersion: "TLSv1.3",
      agent: false,
      maxHeaderSize: 16 * 1024,
      headers: { "content-type": "application/json", "cache-control": "no-store" }
    }, (res) => {
      if (res.socket !== socket || !exportedKeyMaterial || res.statusCode !== 200 || !/^application\/json(?:;|$)/i.test(res.headers["content-type"] ?? "")) {
        req.destroy(Error());
        return;
      }
      const chunks = [];
      let bytes = 0;
      res.on("data", (chunk) => {
        bytes += chunk.length;
        if (bytes > 64 * 1024) req.destroy(Error());
        else chunks.push(chunk);
      });
      res.on("error", no);
      res.on("aborted", () => no(Error()));
      res.on("end", () => {
        try {
          yes({ response: JSON.parse(Buffer.concat(chunks).toString("utf8")), exportedKeyMaterial, imageDigest: identity.verified.imageDigest });
        } catch {
          no(Error());
        }
      });
    });
    req.on("socket", (actual) => {
      if (socket) {
        req.destroy(Error());
        return;
      }
      socket = actual;
      actual.once("secureConnect", () => {
        try {
          if (!actual.getPeerCertificate().raw?.equals(identity.certificate.raw)) throw Error();
          exportedKeyMaterial = relayExportedKeyMaterial(actual);
          actual.disableRenegotiation();
        } catch {
          req.destroy(Error());
        }
      });
      let handshakes = 0;
      actual.on("secure", () => {
        if (++handshakes > 1) req.destroy(Error());
      });
    });
    const timer = setTimeout(() => req.destroy(Error()), 3e4);
    req.on("close", () => clearTimeout(timer));
    req.on("error", no);
    req.end(JSON.stringify({ version: 2, challenge, channelBound: true }));
  });
}
async function verifyCustomer(input, ports = {}) {
  const environment = input.environment === void 0 ? "production" : input.environment;
  if (typeof environment !== "string" || !Object.hasOwn(relaySubjects, environment)) throw Error("Environment must be staging or production");
  if (input.servername !== void 0 && environment !== "staging") throw Error("TLS servername requires explicit staging trust");
  if (environment === "staging" ? typeof input.consoleOrigin !== "string" || !input.consoleOrigin : input.consoleOrigin !== void 0) throw Error();
  const subject = relaySubjects[environment];
  if (![input.cliVersion, input.publicTag, input.relayVersion].every((value) => typeof value === "string" && value.length > 0) || !/^sha256:[0-9a-f]{64}$/.test(input.digest) || !/^sha256:[0-9a-f]{64}$/.test(input.rollbackDigest)) throw Error("Reviewed release identifiers required");
  const load = ports.load ?? (async (p) => JSON.parse(await readFile(p, "utf8")));
  const get = ports.get ?? publicText;
  const pkg = await load(resolve(input.cliRoot, "package.json"));
  if (pkg.name !== "@counterfact-labs/cli" || pkg.version !== input.cliVersion) throw Error("Installed CLI version differs");
  const trust = await load(resolve(input.cliRoot, "dist/gatekeeper/trust/production.json"));
  const page = await get(input.trustPage);
  const link = /\[production\.json\]\(([^\s)]+)\)/.exec(page);
  if (!link || !page.includes(input.publicTag) || !page.includes(input.digest) || !page.includes(input.rollbackDigest)) throw Error("Published trust page differs");
  const trustUrl = new URL(link[1], input.trustPage);
  const pageUrl = new URL(input.trustPage);
  if (trustUrl.origin !== pageUrl.origin || !trustUrl.pathname.startsWith(pageUrl.pathname.slice(0, pageUrl.pathname.lastIndexOf("/") + 1))) throw Error();
  const published = JSON.parse(await get(trustUrl.href));
  if (!isDeepStrictEqual(trust, published) || !trust.imageDigests.includes(input.digest) || !trust.imageDigests.includes(input.rollbackDigest) || JSON.stringify(trust.hardwareModels) !== JSON.stringify(["GCP_INTEL_TDX"])) throw Error("Published and installed trust differ");
  const imp = ports.importModule ?? ((p) => import(pathToFileURL(resolve(input.cliRoot, "dist", p)).href));
  const { connectRelay, prepareRelayTls, stagingRelayTlsPolicy } = await imp("gatekeeper/connection.js");
  const { verifyProductionEvidence } = await imp("gatekeeper/production-attestation.js");
  const messages = await imp("contract/messages.js");
  if (!trust.subjects.includes(subject)) throw Error("Selected environment subject is not admitted");
  const selectedTrust = { ...trust, subjects: [subject] };
  const connectionPolicy = environment === "staging" ? stagingRelayTlsPolicy(selectedTrust, input.consoleOrigin, input.servername) : { trust: selectedTrust };
  const connection = await connectRelay(input.endpoint, connectionPolicy);
  try {
    if (connection.attestedImageDigest !== input.digest) throw Error("Attested image differs");
  } finally {
    connection.close();
  }
  const challenge = randomBytes(32).toString("hex");
  const probe = await health(input.endpoint, challenge, connectionPolicy, prepareRelayTls);
  const h = messages.relayHealthResponse.parse(probe.response);
  if (!h.ok || h.challenge !== challenge || h.filesystem.readOnlyRootFilesystem !== true || h.filesystem.tmpFilesystemType !== "tmpfs" || h.release.relayVersion !== input.relayVersion) throw Error("Challenged health differs");
  const binding = relayHealthBindingValue({ challenge, bootId: h.bootId, facts: { ...h.release, ...h.filesystem } }, probe.exportedKeyMaterial);
  const verified = await verifyProductionEvidence(h.evidence, binding, selectedTrust);
  if (verified.imageDigest !== input.digest || verified.imageDigest !== probe.imageDigest) throw Error();
  const wrong = "sha256:" + ("f".repeat(64) === input.digest.slice(7) ? "e" : "f").repeat(64);
  let refused = false;
  try {
    await verifyProductionEvidence(h.evidence, binding, { ...selectedTrust, imageDigests: [wrong] });
  } catch {
    refused = true;
  }
  if (!refused) throw Error("Wrong digest was accepted");
  return {
    schemaVersion: 1,
    environment,
    subject,
    cliVersion: pkg.version,
    imageDigest: input.digest,
    relayVersion: h.release.relayVersion,
    trustPageUrl: input.trustPage,
    trustPageSha256: sha(page),
    publicTag: input.publicTag,
    authenticated: true,
    tlsChannelVerified: true,
    wrongDigestRejected: true,
    readOnlyRootFilesystem: true,
    tmpFilesystemType: "tmpfs",
    verifiedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
async function main() {
  const { values: v } = parseArgs({ options: {
    "cli-root": { type: "string" },
    "trust-page": { type: "string" },
    endpoint: { type: "string" },
    digest: { type: "string" },
    "cli-version": { type: "string" },
    "public-tag": { type: "string" },
    "relay-version": { type: "string" },
    "rollback-digest": { type: "string" },
    output: { type: "string" },
    environment: { type: "string" },
    servername: { type: "string" },
    "console-origin": { type: "string" }
  } });
  for (const k of ["cli-root", "trust-page", "endpoint", "digest", "cli-version", "public-tag", "relay-version", "rollback-digest", "output"]) if (!v[k]) throw Error();
  const receipt = await verifyCustomer({
    cliRoot: v["cli-root"],
    trustPage: v["trust-page"],
    endpoint: v.endpoint,
    digest: v.digest,
    cliVersion: v["cli-version"],
    publicTag: v["public-tag"],
    relayVersion: v["relay-version"],
    rollbackDigest: v["rollback-digest"],
    environment: v.environment,
    servername: v.servername,
    consoleOrigin: v["console-origin"]
  });
  await writeFile(v.output, JSON.stringify(receipt, null, 2) + "\n", { flag: "wx", mode: 292 });
  process.stdout.write("Attestation, TLS channel, clock and wrong-digest checks passed\n");
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(() => {
  process.stderr.write("Customer attestation verification refused\n");
  process.exitCode = 1;
});
export {
  verifyCustomer
};
