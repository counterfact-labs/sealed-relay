import test, { after, before, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer as httpServer, type Server } from "node:http";
import { createServer as httpsServer } from "node:https";
import type { Socket } from "node:net";
import { connect as tlsConnect, type TLSSocket } from "node:tls";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// The default target is the published artifact, never source/ or a rebuilt copy.
// Historical runs can select untouched bytes with CUSTOMER_VERIFY_TEST_BUNDLE.
const bundle = process.env.CUSTOMER_VERIFY_TEST_BUNDLE
  ? pathToFileURL(resolve(process.env.CUSTOMER_VERIFY_TEST_BUNDLE))
  : new URL("./customer-verify.mjs", import.meta.url);
let verifyCustomer: (input: unknown, ports?: unknown) => Promise<unknown>;
const hostname = "relay.example.test";
const digest = "sha256:" + "1".repeat(64);
const rollbackDigest = "sha256:" + "2".repeat(64);
const cliVersion = "0.0.0-fixture";
const publicTag = "v0.0.0-fixture";
const relayVersion = "0.0.0-fixture";
const bootId = "11111111-1111-4111-8111-111111111111";
// These are the bundle's fixed subject selectors, not live fixture destinations.
const subjectRoot = "https://www.googleapis.com/compute/v1/projects/hosted-web-504419/"
  + "zones/us-central1-a/instances/";
const trust = {
  imageDigests: [digest, rollbackDigest], hardwareModels: ["GCP_INTEL_TDX"],
  subjects: [subjectRoot + "relay-vm", subjectRoot + "relay-staging-vm"],
};
const baseInput = { cliRoot: "/fictional-cli", cliVersion, publicTag, relayVersion, digest, rollbackDigest };
type Certificate = { key: Buffer; cert: Buffer; certificate: X509Certificate };
let directory: string;
const certificates: Record<string, Certificate> = {};

before(async () => {
  ({ verifyCustomer } = await import(bundle.href));
  directory = await mkdtemp(join(tmpdir(), "customer-verify-"));
  const openssl = (...args: string[]) => execFileSync("openssl", args, {
    cwd: directory, stdio: "pipe", timeout: 10_000,
  });
  const names = [["attested", hostname], ["unrelated", hostname], ["wrong-host", "other.example.test"]];
  for (const [name, dnsName] of names) {
    openssl(
      "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "1",
      "-keyout", `${name}.key`, "-out", `${name}.pem`, "-subj", `/CN=${dnsName}`,
      "-addext", `subjectAltName=DNS:${dnsName}`, "-addext", "basicConstraints=critical,CA:TRUE",
      "-addext", "keyUsage=critical,digitalSignature,keyCertSign", "-addext", "extendedKeyUsage=serverAuth",
    );
  }
  // A CA-valid, hostname-valid replacement isolates the exact peer-leaf check.
  openssl(
    "req", "-new", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes",
    "-keyout", "signed.key", "-out", "signed.csr", "-subj", `/CN=${hostname}`,
  );
  await writeFile(join(directory, "signed.ext"), [
    `subjectAltName=DNS:${hostname}`, "basicConstraints=critical,CA:FALSE",
    "keyUsage=critical,digitalSignature", "extendedKeyUsage=serverAuth", "",
  ].join("\n"));
  openssl(
    "x509", "-req", "-in", "signed.csr", "-CA", "attested.pem", "-CAkey", "attested.key",
    "-set_serial", "2", "-days", "1", "-extfile", "signed.ext", "-out", "signed.pem",
  );
  for (const name of ["attested", "unrelated", "wrong-host", "signed"]) {
    const key = await readFile(join(directory, `${name}.key`));
    const cert = await readFile(join(directory, `${name}.pem`));
    certificates[name] = { key, cert, certificate: new X509Certificate(cert) };
  }
});
after(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function listen(t: TestContext, server: Server) {
  const sockets = new Set<Socket>();
  server.on("connection", socket => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  t.after(async () => {
    const closed = new Promise<void>((yes, no) => server.close(error => error ? no(error) : yes()));
    for (const socket of sockets) socket.destroy();
    await closed;
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return address.port;
}

async function fixture(
  t: TestContext, leaf = "attested", recordCertificate = "attested", recordDigest = digest,
  rejectUnauthorized = true,
) {
  const state = {
    identityRequests: 0, healthRequests: 0, parsed: 0, evidenceChecks: 0, closed: 0,
    challenge: "", exporter: "", acceptEvidence: false,
  };
  const laterRefusal = new Error("Fictional health evidence is deliberately unattested");
  const relay = httpsServer({
    key: certificates[leaf].key, cert: certificates[leaf].cert,
    minVersion: "TLSv1.3", maxVersion: "TLSv1.3",
  }, async (request, response) => {
    state.healthRequests++;
    assert.equal(request.method, "POST");
    assert.equal(request.url, "/health");
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    assert.equal(body.version, 2);
    assert.equal(body.channelBound, true);
    assert.match(body.challenge, /^[0-9a-f]{64}$/);
    state.challenge = body.challenge;
    state.exporter = (request.socket as TLSSocket)
      .exportKeyingMaterial(32, "EXPORTER-counterfact-relay-v1", Buffer.alloc(0)).toString("base64url");
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({
      version: 2, ok: true, bootId, challenge: body.challenge,
      release: {
        releaseId: "fictional-release", relayVersion, bundleVersion: "fictional-bundle",
        workloadPolicySha256: "3".repeat(64),
      },
      filesystem: { readOnlyRootFilesystem: true, tmpFilesystemType: "tmpfs" },
      evidence: "e30.e30.ZmljdGlvbmFs",
    }));
  });
  relay.on("tlsClientError", () => {}); // Expected when a test client refuses the certificate.
  const relayPort = await listen(t, relay);
  const consoleServer = httpServer((request, response) => {
    if (request.url === "/tls-identity") {
      state.identityRequests++;
      response.end(JSON.stringify({
        certificatePem: certificates[recordCertificate].cert.toString("utf8"), imageDigest: recordDigest,
      }));
    } else if (request.url === "/release/TRUST.md") {
      response.end(`[production.json](production.json) ${publicTag} ${digest} ${rollbackDigest}`);
    } else if (request.url === "/release/production.json") {
      response.end(JSON.stringify(trust));
    } else { response.writeHead(404); response.end(); }
  });
  const consoleOrigin = `http://127.0.0.1:${await listen(t, consoleServer)}`;
  const endpoint = `https://127.0.0.1:${relayPort}`;
  const input = {
    ...baseInput, endpoint, trustPage: `${consoleOrigin}/release/TRUST.md`,
    environment: "staging", servername: hostname, consoleOrigin,
  };
  const get = async (url: string) => {
    assert.equal(new URL(url).origin, consoleOrigin, "fixture requests must stay on the local console");
    const response = await fetch(url, { signal: AbortSignal.timeout(5_000), redirect: "error" });
    assert.equal(response.status, 200);
    return response.text();
  };
  const ports = {
    load: async (path: string) => {
      if (path === resolve(input.cliRoot, "package.json")) {
        return { name: "@counterfact-labs/cli", version: cliVersion };
      }
      assert.equal(path, resolve(input.cliRoot, "dist/gatekeeper/trust/production.json"));
      return trust;
    },
    get,
    importModule: async (path: string) => {
      switch (path) {
        case "gatekeeper/connection.js": return {
          // This bundle delegates CLI attestation to these ports. Supply a prior
          // attested connection so its *own* health TLS request is reached.
          connectRelay: async () => ({ attestedImageDigest: digest, close: () => { state.closed++; } }),
          stagingRelayTlsPolicy: (selectedTrust: unknown, origin: string, servername: string) =>
            ({ trust: selectedTrust, consoleOrigin: origin, servername }),
          prepareRelayTls: async (
            actualEndpoint: string, policy: { consoleOrigin: string; servername: string },
          ) => {
            assert.equal(actualEndpoint, endpoint);
            assert.equal(policy.consoleOrigin, consoleOrigin);
            const record = JSON.parse(await get(`${policy.consoleOrigin}/tls-identity`));
            // Stand in for the CLI's attested identity result. Do not perform
            // hostname or peer-leaf checks here: the published bundle must.
            return {
              options: { ca: record.certificatePem, servername: policy.servername, rejectUnauthorized },
              certificate: new X509Certificate(record.certificatePem),
              verified: { imageDigest: record.imageDigest },
            };
          },
        };
        case "contract/messages.js": return {
          relayHealthResponse: { parse: (body: unknown) => { state.parsed++; return body; } },
        };
        case "gatekeeper/production-attestation.js": return {
          verifyProductionEvidence: async (evidence: string, binding: { audience: string; nonces: string[] }) => {
            state.evidenceChecks++;
            assert.equal(evidence, "e30.e30.ZmljdGlvbmFs");
            assert.equal(binding.audience, "counterfact-relay-health");
            assert.equal(binding.nonces[0], state.challenge);
            assert.equal(binding.nonces[1], bootId);
            assert.equal(binding.nonces[3], state.exporter, "health must bind the actual TLS socket");
            if (state.acceptEvidence && state.evidenceChecks === 1) return { imageDigest: digest };
            throw laterRefusal;
          },
        };
        default: throw new Error(`Unexpected CLI module: ${path}`);
      }
    },
  };
  return { input, ports, state, laterRefusal, relayPort };
}

async function refusal(f: Awaited<ReturnType<typeof fixture>>) {
  return verifyCustomer(f.input, f.ports).then(
    () => assert.fail("the fictional fixture must never produce a verification receipt"),
    (error: Error & { code?: string }) => error,
  );
}

function noHealth(f: Awaited<ReturnType<typeof fixture>>) {
  // Stricter than rejecting parsed health/evidence below: this also depends on
  // Node destroying the socket before its queued HTTP request reaches the server.
  assert.equal(f.state.healthRequests, 0, "TLS refusal must precede the relay's HTTP health handler");
  assert.equal(f.state.parsed, 0, "untrusted health must not be parsed");
  assert.equal(f.state.evidenceChecks, 0, "TLS refusal must precede health attestation");
  assert.equal(f.state.identityRequests, 1, "health must obtain its attested TLS identity");
  assert.equal(f.state.closed, 1, "the prior connection must be closed");
}

test("published customer verifier refuses a self-signed leaf different from the attested certificate", { timeout: 10_000 }, async t => {
  const f = await fixture(t, "unrelated");
  const error = await refusal(f);
  noHealth(f);
  assert.equal(error.code, "DEPTH_ZERO_SELF_SIGNED_CERT");
});

test("published customer verifier refuses a different leaf even when its CA and hostname validate", { timeout: 10_000 }, async t => {
  const f = await fixture(t, "signed");
  // Prove this is a valid chain first, without the bundle's exact-leaf pin.
  const socket = tlsConnect({ host: "127.0.0.1", port: f.relayPort, servername: hostname,
    ca: certificates.attested.cert, rejectUnauthorized: true, minVersion: "TLSv1.3", maxVersion: "TLSv1.3" });
  t.after(() => socket.destroy());
  await once(socket, "secureConnect");
  assert.equal(socket.authorized, true);
  assert.deepEqual(socket.getPeerCertificate().raw, certificates.signed.certificate.raw);
  socket.destroy();
  const error = await refusal(f);
  noHealth(f);
  assert.notEqual(error, f.laterRefusal);
});

test("published customer verifier refuses an attested certificate for the wrong hostname", { timeout: 10_000 }, async t => {
  const f = await fixture(t, "wrong-host", "wrong-host");
  const error = await refusal(f);
  noHealth(f);
  assert.equal(error.code, "ERR_TLS_CERT_ALTNAME_INVALID");
});

test("published customer verifier enforces TLS validation over injected options", { timeout: 10_000 }, async t => {
  const f = await fixture(t, "wrong-host", "wrong-host", digest, false);
  const error = await refusal(f);
  noHealth(f);
  assert.equal(error.code, "ERR_TLS_CERT_ALTNAME_INVALID");
});

for (const override of ["servername", "consoleOrigin"]) {
  for (const environment of [undefined, "production"]) {
    test(`published customer verifier refuses ${override} outside staging (${environment ?? "default production"})`, async () => {
      let loads = 0;
      const prematureLoad = new Error("CLI loading reached before override refusal");
      const error = await verifyCustomer({
        ...baseInput, environment, [override]: override === "servername" ? hostname : "http://127.0.0.1:1",
      }, { load: async () => { loads++; throw prematureLoad; } }).then(
        () => assert.fail("production override must be refused"), (error: Error) => error,
      );
      assert.equal(loads, 0, "production overrides must be refused before loading CLI files or opening connections");
      assert.notEqual(error, prematureLoad);
      if (override === "servername") assert.match(error.message, /servername requires explicit staging trust/);
    });
  }
}

test("published customer verifier accepts matching TLS and then refuses fictional attestation", { timeout: 10_000 }, async t => {
  const f = await fixture(t);
  const error = await refusal(f);
  assert.equal(error, f.laterRefusal, "the expected refusal is after the TLS and health steps");
  assert.equal(f.state.healthRequests, 1);
  assert.equal(f.state.parsed, 1);
  assert.equal(f.state.evidenceChecks, 1);
  assert.equal(f.state.identityRequests, 1);
  assert.equal(f.state.closed, 1);
});

test("published customer verifier cross-checks the health TLS identity's image digest", { timeout: 10_000 }, async t => {
  const f = await fixture(t, "attested", "attested", rollbackDigest);
  f.state.acceptEvidence = true;
  const error = await refusal(f);
  assert.notEqual(error, f.laterRefusal, "the image mismatch must stop before the wrong-digest control");
  assert.equal(f.state.healthRequests, 1);
  assert.equal(f.state.identityRequests, 1);
  assert.equal(f.state.evidenceChecks, 1);
});
