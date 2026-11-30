/**
 * Runs `load` once and shares its promise with every caller, but forgets it if it rejects:
 * a transient failure (e.g. SecureStore briefly unavailable) must not be cached for the
 * rest of the app's life. Concurrent calls while it is pending share the same attempt.
 */
export function memoizePromise<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => {
    pending ??= load().catch((error: unknown) => {
      pending = null;
      throw error;
    });
    return pending;
  };
}
