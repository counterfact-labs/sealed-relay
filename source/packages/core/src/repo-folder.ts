import { trimSlashes } from "./trim-slashes";
/** Repository folders are scopes, not filesystem roots. Keep their case and
 * interior spelling; only surrounding slashes are interchangeable. */
export function normalizeFolder(folder?: string | null): string {
  return trimSlashes(folder ?? "");
}
/** Optional scopes leave the repository root unset. */
export function normalizeOptionalFolder(folder?: string | null): string | undefined {
  return normalizeFolder(folder) || undefined;
}
/** The scope-relative path, or null when the file is outside the folder. */
export function stripRoot(path: string, folder?: string | null): string | null {
  const root = normalizeFolder(folder);
  if (!root) return path;
  const prefix = `${root}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : null;
}
export function underRoot(path: string, folder?: string | null): boolean {
  return stripRoot(path, folder) !== null;
}
/** Convert a scope-relative path to its repository path. */
export function repoPathFrom(path: string, folder?: string | null): string {
  const root = normalizeFolder(folder);
  return root ? `${root}/${path}` : path;
}
