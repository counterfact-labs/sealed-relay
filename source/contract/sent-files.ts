import { z } from "zod";

/** Local disclosure metadata never enters the findings intake or model request. */
export const sentFileSchema = z.object({ path: z.string().min(1), bytes: z.number().int().nonnegative().safe(), role: z.string().min(1).max(128) }).strict();
export type SentFile = z.infer<typeof sentFileSchema>;

/** Each path reports the largest size sent in one session; older unknown transfers stay unknown. */
export function combineSentFiles(prior: readonly SentFile[] | undefined, current: readonly SentFile[] | undefined): SentFile[] | undefined {
  if (prior === undefined && current === undefined) return undefined;
  const files = new Map<string, SentFile>();
  for (const file of [...prior ?? [], ...current ?? []]) {
    const key = JSON.stringify([file.path, file.role]);
    const existing = files.get(key);
    files.set(key, { ...file, bytes: Math.max(existing?.bytes ?? 0, file.bytes) });
  }
  return [...files.values()].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : a.role < b.role ? -1 : a.role > b.role ? 1 : 0);
}
