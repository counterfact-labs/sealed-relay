/* Pure string code with no node: imports, so client components can use it too.
   Done with loops because a regex for this backtracks quadratically on a long
   run of slashes. */

/** Strips slashes from both ends, or only the end when `trailingOnly` is set. */
export function trimSlashes(text: string, opts: { trailingOnly?: boolean } = {}): string {
  let start = 0;
  let end = text.length;
  if (!opts.trailingOnly) while (start < end && text[start] === "/") start += 1;
  while (end > start && text[end - 1] === "/") end -= 1;
  return text.slice(start, end);
}
