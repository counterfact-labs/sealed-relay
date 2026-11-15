export type ReleaseExecutionProfile = Readonly<{ engineRequired: boolean }>;

/** New consumers use the release family, including preview releases, to decide whether an engine is required. */
export function releaseExecutionProfile(relayVersion: string): ReleaseExecutionProfile {
  const version = /^relay-(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(relayVersion);
  if (!version) throw new Error("Invalid relay version");
  return { engineRequired: +version[1] > 1 || +version[1] === 1 && +version[2] >= 1 };
}

/** Startup and cloud sealing retain the metadata rule only to keep historical release records valid. */
export function bundleExecutionProfile(metadata: { analysis?: unknown }): ReleaseExecutionProfile {
  return { engineRequired: Boolean(metadata.analysis) };
}
