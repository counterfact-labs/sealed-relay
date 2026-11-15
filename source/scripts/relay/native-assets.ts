import { bundleRuntimeInputs } from "./image";
import { assertPublicChildSourcePath } from "./public-source-paths";
import { engineResourcePolicyBytes } from "../../relay/engine-resources";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { nativeAssetInventory } from "../../relay/production-config";
import { hashBytes, regularFile } from "./command";
import { nativeCompilerEnvironment, verifyNativeCompiler } from "./native-bootstrap";
import { nativeElf } from "./native-elf";
import type { NativeCompiler } from "./release-config";

const refused = () => new Error("Native assets refused");

/** Describe supplied public bytes only; this is not a complete image inventory or readiness proof. */
export function describeNativeAssets(assets: Readonly<Record<string, Uint8Array>>) {
  const names = Object.keys(nativeAssetInventory) as (keyof typeof nativeAssetInventory)[];
  if (Object.keys(assets).length !== names.length || names.some(name =>
    !Object.hasOwn(assets, name) || !(assets[name] instanceof Uint8Array) || assets[name].length === 0)) throw refused();
  return names.map(name => ({ name, ...nativeAssetInventory[name], size: assets[name].length, sha256: hashBytes(assets[name]) }));
}

// The confinement fixture and offline asset compiler use the same pinned addon arguments.
export function nativeAddonCompileArguments(root: string, source: string, output: string): string[] {
  return ["-std=c11", "-O2", "-Wall", "-Wextra", "-Werror", "-shared", "-fPIC", "-fno-ident", "-fno-use-linker-plugin",
    `-B${join(root, "bin")}/`, `--sysroot=${join(root, "sysroot")}`, "-nostdinc", "-isystem", join(root, "include/gcc"),
    ...["usr/include", "usr/include/x86_64-linux-gnu", "usr/include/node"].flatMap(path => ["-isystem", join(root, "sysroot", path)]),
    "-nostdlib", "-Wl,--build-id=none", resolve(source), "-o", output];
}

export function validateNativeChannel(bytes: Buffer): void {
  try {
    const elf = nativeElf(bytes);
    // N-API and libc symbols resolve from Node; an addon must bring no loader or library search hooks.
    if (bytes.readUInt16LE(16) !== 3 || elf.interpreter !== undefined || elf.needed.length || elf.searchPath) throw refused();
  } catch { throw refused(); }
}

/** Compile only the public channel into disposable scratch space; no image directory is produced. */
export async function compileNativeChannel(options: { source: string; scratch: string; compiler: NativeCompiler }): Promise<{
  bytes: Buffer; sha256: string; toolchainSha256: string;
}> {
  let folder: string | undefined;
  try {
    const toolchainSha256 = await verifyNativeCompiler(options.compiler);
    const source = resolve(options.source, "relay/native/engine-channel.c");
    await regularFile(source);
    folder = await mkdtemp(join(resolve(options.scratch), "native-channel-"));
    const output = join(folder, "engine-channel.node");
    execFileSync(join(options.compiler.root, "bin/gcc"), nativeAddonCompileArguments(options.compiler.root, source, output), {
      cwd: options.source, env: { ...nativeCompilerEnvironment(options.compiler.root), TMPDIR: folder },
      stdio: ["ignore", "pipe", "pipe"], timeout: 30000,
    });
    await verifyNativeCompiler(options.compiler);
    const bytes = await regularFile(output);
    validateNativeChannel(bytes);
    return { bytes, sha256: hashBytes(bytes), toolchainSha256 };
  } catch { throw refused(); }
  finally { if (folder) await rm(folder, { recursive: true, force: true }); }
}

/** The child has its own public evaluator graph; the loader guard remains unchanged. */
export async function bundleNativeChild(options: { source: string; forbidden: readonly string[] }) {
  const child = await bundleRuntimeInputs({ ...options, entryPoint: "relay/analysis-child-entry.ts" });
  child.inputs.filter(path => !path.split("/").includes("node_modules")).forEach(assertPublicChildSourcePath);
  return child;
}

export async function compileNativeAssets(options: { source: string; scratch: string; compiler: NativeCompiler;
  policy: unknown; forbidden: readonly string[] }): Promise<Readonly<Record<string, Uint8Array>>> {
  const policy = engineResourcePolicyBytes(options.policy);
  const child = await bundleNativeChild(options);
  const channel = await compileNativeChannel(options);
  const assets = { "engine-bootstrap.mjs": child.contents, "engine-channel.node": channel.bytes, "engine-resources.json": policy };
  describeNativeAssets(assets);
  return assets;
}
