import type { JobSettings } from "../settings";

export function notActiveEnabled(settings: JobSettings): boolean {
  // Missing settings belong to older jobs, which must keep their original rules.
  return settings.CF_NOT_ACTIVE_GROUP === "1";
}

/** The caller authenticates the signed bundle before resolving this job choice. */
export function findingActivitySettings(settings: JobSettings, bundle: unknown): JobSettings {
  const supported = typeof bundle === "object" && bundle !== null && "answerFormats" in bundle
    && Array.isArray(bundle.answerFormats) && bundle.answerFormats.includes("findings-activity");
  return Object.freeze({ ...settings, CF_NOT_ACTIVE_GROUP: supported && settings.CF_NOT_ACTIVE_GROUP !== "0" ? "1" : "0" });
}
