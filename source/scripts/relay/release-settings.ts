// Public rebuilds need destination selection without capture or operator dependencies.
export function readReleaseSettings(env: NodeJS.ProcessEnv): { testReleaseEnabled: boolean } {
  return { testReleaseEnabled: env.CF_RELAY_TEST_RELEASE === "1" };
}

export function releaseDestination(env: NodeJS.ProcessEnv): "rehearsal" | "production" {
  return readReleaseSettings(env).testReleaseEnabled ? "rehearsal" : "production";
}
