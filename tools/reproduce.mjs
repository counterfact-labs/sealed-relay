/* global process */
import { checkedChildHash } from "./reproduction-record.ts";
import { reviewedWorkspaceAlias } from "./reviewed-workspace.ts";
import { bundleCustomerVerifier } from "./customer-verifier-bundle.ts";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { cp, lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const json = async path => JSON.parse(await readFile(path, "utf8"));

// These locations satisfy the release schema, but never select new release pins.
// The six evidence references are not read by the public image driver.
const localPathSlots = {
  workloadTrust: ["workloadTrust", "path"], trustValues: ["trustValues", "path"],
  cloudConfig: ["cloudConfig", "path"], startup: ["startup", "path"], credential: ["credential", "path"],
  imageSigningPublicKey: ["imageSigning", "publicKey", "path"], nativeCompilerRoot: ["nativeCompiler", "root"],
};

export function withLocalPaths(record, paths) {
  if (paths === undefined) {
    if (Object.values(localPathSlots).some(slot => slot.reduce((value, key) => value?.[key], record.image?.config) === null))
      throw new Error("Supply --local-paths <local-paths.json>; see REPRODUCE.md");
    return record;
  }
  if (!paths || Array.isArray(paths) || typeof paths !== "object" ||
    Object.keys(paths).length !== Object.keys(localPathSlots).length ||
    Object.keys(paths).some(key => !Object.hasOwn(localPathSlots, key))) throw new Error("Invalid local paths: use exactly the seven documented fields");
  const effective = structuredClone(record);
  for (const [name, slot] of Object.entries(localPathSlots)) {
    const path = paths[name];
    if (typeof path !== "string" || !path.startsWith("/") || path.length > 4096 || /[\r\n\0]/.test(path) ||
      (name === "nativeCompilerRoot" && !/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(path)))
      throw new Error(`Invalid local paths: ${name} must be an absolute path accepted by the release schema`);
    const parent = slot.slice(0, -1).reduce((value, key) => value?.[key], effective.image?.config);
    if (!parent || !Object.hasOwn(parent, slot.at(-1))) throw new Error("Invalid local paths: release configuration has no matching slot");
    parent[slot.at(-1)] = path;
  }
  return effective;
}

export async function checkedFile(path, expected) {
  if (!(await lstat(path)).isFile()) throw new Error(`Expected a regular file: ${path}`);
  const bytes = await readFile(path);
  if (hash(bytes) !== expected) throw new Error(`Input hash differs: ${path}`);
  return bytes;
}

export async function verifySourceInventory(root) {
  const inventory = new Map();
  const lines = (await readFile(join(root, "SHA256SUMS"), "utf8")).trim().split("\n");
  for (const line of lines) {
    const match = /^([0-9a-f]{64}) {2}([a-zA-Z0-9_@./-]+)$/.exec(line);
    if (!match || match[2].split("/").some(part => ["", ".", ".."].includes(part)) ||
      match[2] === "SHA256SUMS" || inventory.has(match[2])) throw new Error("Invalid source inventory");
    inventory.set(match[2], match[1]);
  }
  const actual = [];
  async function walk(folder, prefix) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = `${prefix}${entry.name}`;
      if (entry.isDirectory()) await walk(join(folder, entry.name), `${path}/`);
      else {
        if (!entry.isFile()) throw new Error("Source inventory requires regular files");
        if (path !== "SHA256SUMS") actual.push(path);
      }
    }
  }
  await walk(root, "");
  if (actual.length !== inventory.size || actual.some(path => !inventory.has(path))) throw new Error("Source inventory differs");
  for (const [path, expected] of inventory) await checkedFile(join(root, path), expected);
}

export function runCommand(program, commandArgs, cwd, env) {
  try {
    return execFileSync(program, commandArgs,
      { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 });
  } catch {
    // Tool diagnostics may contain local data. Give a local rerun without copying those bytes.
    throw new Error(`Command failed: ${JSON.stringify([program, ...commandArgs])}\nWorking directory: ${cwd ?? process.cwd()}\nRerun the command there for diagnostics.`);
  }
}

export async function bundleReproductionDriver(source, driver, esbuild) {
  const resolveDir = join(source, "scripts/relay/public");
  // esbuild resolves stdin imports only from an existing directory. Preserve the driver's relative
  // imports while requiring only the computed build sources in the snapshot.
  await mkdir(resolveDir, { recursive: true });
  const driverPath = join(source, ".public-reproduce.mjs");
  const environmentHash = hash(await readFile(join(source, "contract/runtime-environment.ts")));
  await esbuild.build({ stdin: { contents: driver, resolveDir, sourcefile: "reproduce-driver.ts", loader: "ts" },
    outfile: driverPath, bundle: true, platform: "node", target: "node24", format: "esm", packages: "external",
    define: { __RELAY_RUNTIME_ENVIRONMENT_SOURCE_SHA256__: JSON.stringify(environmentHash) },
    alias: reviewedWorkspaceAlias(source), logLevel: "silent" });
  return driverPath;
}

export async function main(args, root = repository) {
  const runtimeOnly = args[0] === "--runtime-only";
  const localPathsFile = !runtimeOnly && args.length === 4 && args[2] === "--local-paths" ? resolve(args[3]) : undefined;
  if (args.length !== 2 && !localPathsFile) throw new Error("Usage: node tools/reproduce.mjs <artifact-directory> <new-output-directory> [--local-paths <local-paths.json>] OR --runtime-only <new-output-directory>");
  const input = runtimeOnly ? undefined : resolve(args[0]), output = resolve(args[1]);
  if (output === root || output.startsWith(root + sep) || /[,\r\n]/.test(output)) throw new Error("Use a new output directory outside this snapshot, without commas or line breaks");
  await verifySourceInventory(root);
  const record = await json(join(root, "reproduction.json"));
  if (record.schemaVersion !== 1 || typeof record.relayVersion !== "string" || !(/^[a-zA-Z0-9._-]+$/).test(record.relayVersion) || !/^[0-9a-f]{64}$/.test(record.runtimeSha256))
    throw new Error("Invalid reproduction metadata");
  checkedChildHash(record);
  if (!runtimeOnly) {
    if (!record.image) throw new Error("The release image digest and encrypted input hashes are pending; see VERIFY.md. No install or build was started.");
    const encryptedInputs = [["sealed.json", "opt/counterfact/bundle/sealed.json"],
      ["model-credential.enc", "opt/counterfact/relay/model-credential.enc"]];
    if (record.image.config?.engine) encryptedInputs.push(["engine-sealed.json", "opt/counterfact/bundle/engine-sealed.json"]);
    for (const [name, payload] of encryptedInputs) {
      try { await checkedFile(join(input, name), record.image.payloadSha256[payload]); }
      catch { throw new Error("Exact release sealed.json and model-credential.enc are required, together with any pinned engine-sealed.json; see VERIFY.md. No install or build was started."); }
    }
  }
  const effectiveRecord = runtimeOnly ? record : withLocalPaths(record, localPathsFile ? await json(localPathsFile) : undefined);
  if (process.versions.node !== record.nodeVersion) throw new Error(`Use Node ${record.nodeVersion}`);
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, DOCKER_CONFIG: process.env.DOCKER_CONFIG };
  const run = (program, commandArgs, cwd) => runCommand(program, commandArgs, cwd, env);
  if (run("npm", ["--version"]).trim() !== record.npmVersion) throw new Error(`Use npm ${record.npmVersion}`);
  await mkdir(output, { mode: 0o700 });
  // Keep the inventoried metadata byte-for-byte intact. Local locations live only
  // in private output metadata; its hash is never compared with a release pin.
  const metadata = runtimeOnly ? join(root, "reproduction.json") : join(output, "local-reproduction.json");
  if (!runtimeOnly) await writeFile(metadata, JSON.stringify(effectiveRecord, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  const driver = await readFile(join(root, "tools/reproduce-driver.ts"), "utf8");
  const customerVerifierSha256 = hash(await readFile(join(root, "tools/customer-verify.mjs")));
  const results = [];
  for (const name of ["first", "second"]) {
    const snapshot = join(output, `${name}-source`), context = join(output, `${name}-context`);
    await cp(join(root, "source"), snapshot, { recursive: true, dereference: false, errorOnExist: true, force: false });
    // Locked public dependencies are installed separately for each build; no lifecycle script runs.
    await writeFile(join(output, `${name}-npm.log`), run("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], snapshot));
    const require = createRequire(join(snapshot, "package.json")), esbuild = require("esbuild");
    const customerVerifier = await bundleCustomerVerifier(snapshot);
    if (hash(customerVerifier) !== customerVerifierSha256) throw new Error("Customer verifier differs from published bundle");
    await writeFile(join(output, `${name}-customer-verify.mjs`), customerVerifier, { flag: "wx", mode: 0o444 });
    const driverPath = await bundleReproductionDriver(snapshot, driver, esbuild);
    const result = run(process.execPath, [driverPath, snapshot, context, metadata,
      input ?? "", join(output, `${name}.tar`), runtimeOnly ? "runtime" : "image"], snapshot);
    results.push({ ...JSON.parse(result), customerVerifierSha256 });
  }
  const identity = result => runtimeOnly ? result.runtimeSha256 : `${result.digest} ${result.contextSha256}`;
  if (identity(results[0]) !== identity(results[1])) throw new Error("Independent builds differ");
  await writeFile(join(output, "verification.json"), JSON.stringify({ relayVersion: record.relayVersion,
    mode: runtimeOnly ? "runtime-only" : "image", results }, null, 2) + "\n");
  process.stdout.write(runtimeOnly ? `Both runtime bundles match ${record.relayVersion}: ${results[0].runtimeSha256}\n`
    : `Both images match ${record.relayVersion}: ${results[0].digest}\n`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
