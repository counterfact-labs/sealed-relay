const discard: (...args: unknown[]) => void = () => {};

// Provider diagnostics can contain whole requests, responses and nested error objects.
export const productionProviderLogging = Object.freeze({
  logLevel: "off" as const,
  logger: Object.freeze({ debug: discard, info: discard, warn: discard, error: discard }),
});

export function reportProductionStartupFailure(): void {
  process.stderr.write('{"code":"startup_failed"}\n');
}

/** Fatal errors must stop the workload without Node printing customer content or program source. */
export function installProductionFailureBoundary(isReady: () => boolean = () => true): () => void {
  const stop = () => {
    try { if (!isReady()) reportProductionStartupFailure(); } finally { process.exit(1); }
  };
  process.on("uncaughtException", stop);
  process.on("unhandledRejection", stop);
  return () => {
    process.off("uncaughtException", stop);
    process.off("unhandledRejection", stop);
  };
}
