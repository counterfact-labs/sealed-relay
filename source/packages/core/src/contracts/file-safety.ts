import { dirname, isAbsolute, posix, relative, resolve, sep } from "node:path";
import { stripRoot } from "../repo-folder";
import type { JobSettings } from "../settings";
import type { FileAdmissionContext } from "./files";

export type ReadRoute = "github" | "local-folder" | "upload";
export type FileSafetyRefusal = "secret" | "excluded" | "out-of-scope";
export type FileSafety = { admitted: true } | { admitted: false; reason: FileSafetyRefusal };
/** Resolved absolute target and root, plus the original absolute path for an explicit override. */
type ExclusionRule = { path: string; tree: boolean };
export type LocalTarget = { path: string; root: string; selectedPath?: string;
  /** Canonical parent of the lexical path, supplied when Git can check this checkout. */
  parent?: string; excludedTargets?: readonly ExclusionRule[] };
/** Only local admission consumes this choice; hosted reads retain their existing rules. */
export function respectGitignore(settings: JobSettings): boolean {
  return settings.CF_RESPECT_GITIGNORE !== "0";
}
/** Resolved targets are checked unless a source job explicitly requests legacy reads. */
export function localSymlinkGuardEnabled(settings: JobSettings): boolean {
  return settings.CF_LOCAL_SYMLINK_GUARD !== "0";
}
/** Explicit entries keep the same safety rules as the imported files they can reach. */
export function entrySafetySettings(settings: JobSettings): JobSettings {
  return { ...settings, CF_LOCAL_SYMLINK_GUARD: "1", CF_RESPECT_GITIGNORE: "1", CF_SECRET_SCAN: "1" };
}
/** Secrets stay out even when a skill reference would otherwise be guaranteed. */
const EXTENSIONLESS_SECRET_FILE_RE = /(^|\/)\.?(?:credentials|secrets)$/i;
const SECRET_PATH_RE = /(^|\/)(\.env(?:\.[^/]*)?|\.(?:npmrc|pypirc|netrc)|(?:secret|secrets|token|tokens)\.json|(?:credentials|secrets)\.(?:json|ya?ml)|secrets\.toml|[^/]+-credentials\.json|service-account[^/]*\.json|id_(?:rsa|dsa|ecdsa|ed25519)|[^/]+\.(?:pem|key|p12|pfx|tfvars|tfstate|ppk|jks|keystore))$/i;
export const SECRET_FILE_RE = new RegExp(`${SECRET_PATH_RE.source}|${EXTENSIONLESS_SECRET_FILE_RE.source}`, "i");
/** Explicit pointers and guaranteed references cannot override secret-file exclusions. */
export function isReadableRepoPath(path: string, directory = false): boolean {
  return !(directory ? SECRET_PATH_RE : SECRET_FILE_RE).test(path.replace(/\\/g, "/"));
}
export function secretFileWarning(path: string): string {
  return `Secret file was not read: ${path}.`;
}
export function fileRefusalWarning(path: string, reason: "secret" | "out-of-scope"): string {
  return reason === "secret" ? secretFileWarning(path) : `File outside the folder was not read: ${path}.`;
}
/** The caller supplies resolved targets; this owner makes no filesystem reads or selection decisions. */
export type FileSafetyAsk = FileAdmissionContext & {
  route: ReadRoute; root?: string | null;
  listing?: ReadonlySet<string> | ReadonlyMap<string, number>;
  localTarget?: LocalTarget;
  /** Git supplies path facts; only local permission applies them. */
  gitIgnored?: ReadonlySet<string>;
  /** Only a directly selected file may use the existing outside-folder exception. */
  allowSelectedFile?: boolean;
  /** Explicit proposals must verify targets even under the legacy link policy. */
  requireLocalTarget?: boolean;
};

/** These permissions apply before semantic roles, file types or stage budgets. */
export function checkFileSafety(settings: JobSettings, file: { path: string; directory?: boolean }, ask: FileSafetyAsk): FileSafety {
  const rel = stripRoot(file.path, ask.root);
  if (rel === null) return { admitted: false, reason: "out-of-scope" };
  if (!isReadableRepoPath(file.path, file.directory)) return { admitted: false, reason: "secret" };
  // Git cannot check lexical descendants through a directory symlink.
  const uncheckedParent = localSymlinkGuardEnabled(settings) && ask.gitIgnored !== undefined && ask.localTarget?.parent !== undefined &&
    ask.localTarget.parent !== dirname(resolve(ask.localTarget.root, file.path));
  if (ask.route === "local-folder" && respectGitignore(settings) &&
    (uncheckedParent || ask.gitIgnored?.has(file.path) || ask.localTarget && (ask.gitIgnored?.has(ask.localTarget.path) || ask.gitIgnored?.has(resolve(ask.localTarget.root, file.path))))) return { admitted: false, reason: "excluded" };
  if (isExplicitlyExcluded(file.path, ask.exclusions) || ask.route === "local-folder" && ask.localTarget &&
    (isExplicitlyExcluded(relative(ask.localTarget.root, ask.localTarget.path), ask.exclusions) ||
      ask.localTarget.excludedTargets?.some(rule => matchesExclusion(ask.localTarget!.path, rule)))) return { admitted: false, reason: "excluded" };
  if (ask.exclusions?.length && ask.listing && !ask.listing.has(file.path)) return { admitted: false, reason: "excluded" };
  if (ask.route === "local-folder" && (localSymlinkGuardEnabled(settings) || ask.requireLocalTarget) && ask.localTarget) {
    // The reader resolves links; admission owns the rules for their final targets.
    const target = relative(ask.localTarget.root, ask.localTarget.path);
    // A directly selected file may be outside the folder; a link may not lead there.
    const selectedFile = ask.allowSelectedFile && ask.localTarget.path === ask.localTarget.selectedPath;
    if (!selectedFile && (target === ".." || target.startsWith(`..${sep}`) || isAbsolute(target))) return { admitted: false, reason: "out-of-scope" };
    if (!isReadableRepoPath(target, file.directory)) return { admitted: false, reason: "secret" };
  }
  return { admitted: true };
}

function exclusionRules(exclusions: readonly string[] = []): ExclusionRule[] {
  return exclusions.map(exclusion => {
    const pattern = exclusion.replace(/\\/g, "/");
    const tree = pattern.endsWith("/**");
    const source = tree ? pattern.slice(0, -3) : pattern;
    const base = posix.normalize(source);
    // Normalizing dot segments must not turn an unsupported pattern into a valid path.
    if (!pattern || source.includes("*") || source.includes("\0") || source.split("/").includes("..") || posix.isAbsolute(pattern) || /^[A-Za-z]:/.test(base)) {
      throw new Error("Use repository-relative exclusion paths or directory trees ending in /**.");
    }
    return { path: base, tree };
  });
}
function matchesExclusion(path: string, rule: ExclusionRule): boolean {
  const normalized = posix.normalize(path.replace(/\\/g, "/"));
  const base = posix.normalize(rule.path.replace(/\\/g, "/"));
  return normalized === base || rule.tree && (base === "."
    ? normalized !== ".." && !normalized.startsWith("../") && !posix.isAbsolute(normalized)
    : normalized.startsWith(base.endsWith("/") ? base : `${base}/`));
}
function isExplicitlyExcluded(path: string, exclusions: readonly string[] = []): boolean {
  return exclusionRules(exclusions).some(rule => matchesExclusion(path, rule));
}

/** Exclusion bases can be links too; the adapter supplies resolution without interpreting patterns. */
export async function resolveLocalExclusions(context: FileAdmissionContext, resolve: (path: string) => Promise<string | null>): Promise<ExclusionRule[]> {
  const targets: ExclusionRule[] = [];
  for (const rule of exclusionRules(context.exclusions)) {
    const target = await resolve(rule.path);
    if (target !== null) targets.push({ ...rule, path: target });
  }
  return targets;
}
