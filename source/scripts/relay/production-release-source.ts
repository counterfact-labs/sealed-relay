export const productionReleaseSourcePrefix = "export const productionRelease = ";
export const productionReleaseSourceSuffix = " as const;\n";

/** Read generated JSON without executing code from the source checkout. */
export function readProductionRelease(source: string) {
  if (!source.startsWith(productionReleaseSourcePrefix) || !source.endsWith(productionReleaseSourceSuffix)) throw new Error("Invalid production release source");
  return JSON.parse(source.slice(productionReleaseSourcePrefix.length, -productionReleaseSourceSuffix.length));
}

