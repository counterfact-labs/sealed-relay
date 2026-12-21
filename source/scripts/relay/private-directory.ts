import { constants, openSync, closeSync, fsyncSync, unlinkSync, writeFileSync } from "node:fs";
import { lstat, open, realpath, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

/** Private evidence and build inputs must stay outside ordinary and linked checkouts. */
export async function outsideGitCheckout(path: string): Promise<string> {
  const parent = await realpath(path);
  for (let directory = parent; ; directory = dirname(directory)) {
    try {
      const git = join(directory, ".git");
      const marker = await lstat(git);
      if (!marker.isDirectory()) throw new Error("Output must be outside any checkout");
      await lstat(join(git, "HEAD"));
      throw new Error("Output must be outside any checkout");
    }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    if (dirname(directory) === directory) break;
  }
  return parent;
}

/** Walk lexical parents so a reviewed output cannot cross a symlink alias. */
export async function requireDirectoryPath(path: string): Promise<void> {
  for (let directory = resolve(path); ; directory = dirname(directory)) {
    if (!(await lstat(directory)).isDirectory()) throw new Error();
    if (dirname(directory) === directory) return;
  }
}

/** Shared custody checks; callers retain their own refusal messages and path constraints. */
export async function requirePrivateDirectory(path: string): Promise<void> {
  await requireDirectoryPath(path);
  const info = await lstat(path);
  if ((info.mode & 0o777) !== 0o700 || process.getuid && info.uid !== process.getuid()) throw new Error();
}

/** Receipt owners keep their own error codes while sharing the same custody rule. */
export async function requirePrivateFile(path: string, refuse: () => never = () => { throw new Error(); }): Promise<void> {
  const info = await lstat(path);
  if (!info.isFile() || (info.mode & 0o777) !== 0o600 || info.uid !== process.getuid!()) refuse();
}

/** Remove only this call's incomplete file; an existing receipt or link is never ours to delete. */
export async function writeExclusiveFile(path: string, bytes: string | Uint8Array, mode: number): Promise<void> {
  const file = await open(path, "wx", mode);
  try {
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  } catch (error) { await unlink(path).catch(() => {}); throw error; }
}

/** Exclusive creation preserves an earlier receipt and never follows an existing symlink. */
export async function writePrivateFile(path: string, bytes: string | Uint8Array): Promise<void> {
  await writeExclusiveFile(path, bytes, 0o600);
}

/** Flush directory entries before any operation depends on the names just saved. */
export async function syncDirectory(path: string): Promise<void> {
  const directory = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY);
  try { await directory.sync(); } finally { await directory.close(); }
}


/** Synchronous cloud journals must reach disk before a dependent dispatch begins. */
export function writePrivateFileSync(path: string, bytes: string | Uint8Array): void {
  const file = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    try { writeFileSync(file, bytes); fsyncSync(file); } finally { closeSync(file); }
    const directory = openSync(dirname(path), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY);
    try { fsyncSync(directory); } finally { closeSync(directory); }
  } catch (error) { try { unlinkSync(path); } catch { /* Preserve the original failure. */ } throw error; }
}
