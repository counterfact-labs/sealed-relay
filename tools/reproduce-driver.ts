// Resolve imports from this original directory when bundling against a copied source tree.
import { checkedChildHash } from "./reproduction-record.ts";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { bundleRuntime, stageRuntime } from "../image.ts";
import { buildOciImage, verifyCompilerToolchain, verifyBuilderToolchain } from "../toolchain.ts";
import { releaseConfig, reviewedBaseDiffIds, type ReleaseConfig } from "../release-config.ts";
import { inspectImage } from "../oci.ts";
import { hashBytes } from "../command.ts";
import { compileNativeBootstrap } from "../native-bootstrap.ts";
import { bundleNativeChild, compileNativeAssets, readNativeBuildSelection } from "../native-assets.ts";
import { imageFiles } from "../../../relay/production-config.ts";
import { writeExclusiveFile } from "../private-directory.ts";

type ImageRecord = {
  config: ReleaseConfig; baseDiffIds: string[]; payloadSha256: Record<string, string>;
  modelCredentialSha256: string; contextSha256: string; digest: string; publicKey: string;
};
type Reproduction = { relayVersion: string; nodeVersion: string; esbuildVersion: string; runtimeSha256: string; childSha256?: string; image: ImageRecord | null };

const [source, context, metadata, input, artifact, mode] = process.argv.slice(2);
const record = JSON.parse(await readFile(metadata, "utf8")) as Reproduction;
const childSha256 = checkedChildHash(record);
const nativeBuild = readNativeBuildSelection(await readFile(join(source, "relay/production-release.ts"), "utf8"));
verifyCompilerToolchain(record);
await mkdir(context);
if (mode === "runtime") {
  const runtime = await bundleRuntime({ source, entryPoint: "relay/production-server.ts", forbidden: [] });
  if (hashBytes(runtime.contents) !== record.runtimeSha256) throw new Error("Runtime differs from release");
  await writeFile(join(context, "runtime.mjs"), runtime.contents, { mode: 0o444 });
  if (childSha256 !== undefined && hashBytes((await bundleNativeChild({ source, forbidden: [], ...nativeBuild.options })).contents) !== childSha256)
    throw new Error("Analysis child differs from release");
  process.stdout.write(JSON.stringify({ runtimeSha256: hashBytes(runtime.contents), runtimeInputs: runtime.inputs.length }));
} else {
  if (!record.image) throw new Error("Release image metadata is pending");
  const image = record.image, config = releaseConfig.parse(image.config);
  verifyCompilerToolchain(config);
  verifyBuilderToolchain(config);
  const base = reviewedBaseDiffIds(config);
  if (JSON.stringify(base) !== JSON.stringify(image.baseDiffIds)) throw new Error("Base differs from release");
  const encoded = await readFile(join(input, "model-credential.enc"), "utf8");
  const credential = Buffer.from(encoded.trim(), "base64");
  if (hashBytes(credential) !== image.modelCredentialSha256) throw new Error("Credential input differs from release");
  const bootstrap = await compileNativeBootstrap(source, join(source, ".native-build"), { ...config, ...nativeBuild.options });
  if (bootstrap.sha256 !== image.payloadSha256["app/lock-root"]) throw new Error("Native bootstrap differs from release");
  const publicKey = join(source, ".release.pub");
  await writeExclusiveFile(publicKey, image.publicKey, 0o444);
  const nativeAssets = config.engine ? await compileNativeAssets({ source, scratch: context, compiler: config.nativeCompiler!,
    policy: config.engineResources, forbidden: [], ...nativeBuild.options }) : undefined;
  await stageRuntime({ release: config, nativeAssets, ...(config.engine ? { engine: join(input, "engine-sealed.json"), enginePin: config.engine } : {}), source, destination: context, bundle: join(input, "sealed.json"), publicKey,
    bootstrap: await readFile(bootstrap.path), credential, forbidden: [] });
  const names = [".dockerignore", "Dockerfile", ...Object.keys(imageFiles(!!config.engine))];
  const hashes = await Promise.all(names.map(async name => [name, hashBytes(await readFile(join(context, name)))]));
  const contextSha256 = hashBytes(JSON.stringify(hashes));
  if (contextSha256 !== image.contextSha256) throw new Error("Context differs from release");
  buildOciImage(config, context, artifact);
  const result = await inspectImage(artifact, [], base, image.payloadSha256);
  if (result.digest !== image.digest || Date.parse(result.created) !== config.sourceEpoch * 1000) throw new Error("Image differs from release");
  process.stdout.write(JSON.stringify({ ...result, contextSha256 }));
}
