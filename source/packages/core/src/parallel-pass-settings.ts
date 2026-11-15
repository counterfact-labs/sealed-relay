/** Use the saved switches and product limits so a resumed job keeps its scheduling. */
export function readParallelPassSettings(settings: Readonly<Record<string, string | undefined>>, execution: {
  passConcurrency?: number; forLocal?: boolean;
} = {}): { enabled: boolean; concurrency: number } {
  const concurrency = Number(settings.CF_PASS_CONCURRENCY ?? (execution.forLocal ? 4 : 3));
  return { enabled: settings.CF_PARALLEL_PASSES !== "0", concurrency: execution.passConcurrency ??
    (Number.isSafeInteger(concurrency) && concurrency > 0 ? concurrency : 3) };
}
