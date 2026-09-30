// Only the saved import operations use this helper. Creation uses a stable job
// ID, rows are immutable checkpoints, and publication has a database receipt.
export function isTransientImportError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /timed?\s*out|timeout|failed to fetch|network\s*error|network request failed|load failed/i.test(message);
}

export async function retryImportWrite<T>(write: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await write();
    } catch (error) {
      if (attempt >= 2 || !isTransientImportError(error)) throw error;
      await new Promise(resolve => setTimeout(resolve, attempt === 0 ? 400 : 1200));
    }
  }
}
