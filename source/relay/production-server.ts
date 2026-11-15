import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createProductionStartup, productionConfig } from "./production-composition.ts";
import { runProductionStartup } from "./production-startup.ts";

export { createProductionStartup, productionConfig, type ProductionDependencies } from "./production-composition.ts";

export async function main(startup = createProductionStartup(productionConfig, {})): Promise<number> {
  return runProductionStartup(startup);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) process.exitCode = await main();
