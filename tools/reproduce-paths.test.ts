import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, writeFile, rm, lstat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { withLocalPaths, main } = await import(new URL("./reproduce.mjs", import.meta.url).href);
const published = await readFile(new URL("../reproduction.json", import.meta.url), "utf8");
const paths = {
  workloadTrust: "/tmp/evidence/workload.json", trustValues: "/tmp/evidence/trust.json",
  cloudConfig: "/tmp/evidence/cloud.yaml", startup: "/tmp/evidence/startup.sh",
  credential: "/tmp/evidence/credential.json", imageSigningPublicKey: "/tmp/evidence/key.pem",
  nativeCompilerRoot: "/tmp/compiler",
};

test("local paths fill only the seven slots without changing published pins or metadata", () => {
  const record = JSON.parse(published), before = JSON.stringify(record);
  const effective = withLocalPaths(record, paths);
  assert.equal(effective.image.config.workloadTrust.path, "/tmp/evidence/workload.json");
  assert.equal(effective.image.config.trustValues.path, "/tmp/evidence/trust.json");
  assert.equal(effective.image.config.cloudConfig.path, "/tmp/evidence/cloud.yaml");
  assert.equal(effective.image.config.startup.path, "/tmp/evidence/startup.sh");
  assert.equal(effective.image.config.credential.path, "/tmp/evidence/credential.json");
  assert.equal(effective.image.config.imageSigning.publicKey.path, "/tmp/evidence/key.pem");
  assert.equal(effective.image.config.nativeCompiler.root, "/tmp/compiler");
  for (const name of ["workloadTrust", "trustValues", "cloudConfig", "startup", "credential"])
    effective.image.config[name].path = null;
  effective.image.config.imageSigning.publicKey.path = null;
  effective.image.config.nativeCompiler.root = null;
  assert.deepEqual(effective, record);
  assert.equal(JSON.stringify(record), before);
});

test("missing, extra, nonabsolute, or malformed local paths cannot override release pins", () => {
  const record = JSON.parse(published);
  assert.throws(() => withLocalPaths(record), /--local-paths/);
  for (const input of [null, [], {}, { ...paths, compilerSha256: "0".repeat(64) },
    { ...paths, credential: undefined }, { ...paths, startup: "relative" },
    { ...paths, nativeCompilerRoot: "/tmp/compiler.v1" }, { ...paths, startup: "/tmp/bad\npath" },
    { ...paths, startup: "/tmp/bad\0path" }])
    assert.throws(() => withLocalPaths(record, input), /local paths/i);
});

test("full-image CLI reads external local paths and refuses missing slots before tools or output", async () => {
  const folder = await mkdtemp(join(tmpdir(), "relay-local-paths-"));
  try {
    const source = join(folder, "source"), output = join(folder, "output");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(source);
    const record = JSON.parse(published);
    const hash = createHash("sha256").update("hello").digest("hex");
    for (const payload of Object.keys(record.image.payloadSha256)) record.image.payloadSha256[payload] = hash;
    // Reaching the Node version check proves path handling completed, without installing anything.
    record.nodeVersion = "0.0.0";
    const metadata = JSON.stringify(record);
    await writeFile(join(source, "reproduction.json"), metadata);
    await writeFile(join(source, "SHA256SUMS"), `${createHash("sha256").update(metadata).digest("hex")}  reproduction.json\n`);
    for (const name of ["sealed.json", "engine-sealed.json", "model-credential.enc"])
      await writeFile(join(folder, name), "hello");
    const config = join(folder, "paths.json");
    await writeFile(config, JSON.stringify(paths));
    await assert.rejects(main([folder, output], source), /--local-paths/);
    await assert.rejects(main([folder, output, "--local-paths", config], source), /Use Node 0.0.0/);
    await writeFile(config, JSON.stringify({ ...paths, sourceEpoch: 1 }));
    await assert.rejects(main([folder, output, "--local-paths", config], source), /local paths/i);
    await assert.rejects(main(["--runtime-only", output, "--local-paths", config], source), /Usage:/);
    await assert.rejects(lstat(output), { code: "ENOENT" });
    assert.equal(await readFile(join(source, "reproduction.json"), "utf8"), metadata);
  } finally { await rm(folder, { recursive: true, force: true }); }
});
