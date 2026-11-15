import type { JobSettings } from "../settings";

/** Callers authenticate signed metadata before using its advertised formats. */
export function findingAudienceEnabled(settings: JobSettings, bundle?: unknown): boolean {
  if (settings.CF_FINDING_AUDIENCE === "0") return false;
  if (settings.CF_FINDING_AUDIENCE === "1") return true;
  return typeof bundle === "object" && bundle !== null && "answerFormats" in bundle
    && Array.isArray(bundle.answerFormats) && bundle.answerFormats.includes("findings-audience");
}

/** Capture the bundle choice once so planning, cleanup and presentation agree. */
export function findingAudienceSettings(settings: JobSettings, bundle?: unknown): JobSettings {
  return Object.freeze({ ...settings, CF_FINDING_AUDIENCE: findingAudienceEnabled(settings, bundle) ? "1" : "0" });
}
