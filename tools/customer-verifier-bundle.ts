import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { reviewedWorkspaceAlias } from "./reviewed-workspace.ts";

/** Resolve both dependencies and source aliases from the checkout being reproduced. */
export async function bundleCustomerVerifier(sourceDirectory: string): Promise<Buffer> {
  const source = resolve(sourceDirectory);
  const { build } = createRequire(join(source, "package.json"))("esbuild") as typeof import("esbuild");
  const result = await build({ entryPoints: [join(source, "scripts/relay/public/customer-verify.mjs")],
    bundle: true, write: false, platform: "node", target: "node24", format: "esm", logLevel: "silent",
    // Retain dependency license notices in the standalone program.
    legalComments: "inline",
    // Keep dependency paths relative to this checkout even when its npm cache uses symlinks.
    preserveSymlinks: true, absWorkingDir: source, alias: reviewedWorkspaceAlias(source) });
  return Buffer.from(result.outputFiles[0].contents);
}
