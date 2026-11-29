import type { QueryClient } from "@tanstack/react-query";

/** Quiet time after the last event before the batch is read; one action's events come within it. */
export const BATCH_QUIET_MS = 600;
/** A steady stream of events still gets a read this often. */
export const BATCH_MAX_MS = 1_500;

/**
 * Collects query-key prefixes from the ops stream and refetches each once per burst. A read
 * already under way is not cancelled (the server would finish it anyway): it completes, then the
 * key is read once more, since that read may predate the news.
 */
export function createRefetchBatch(queryClient: QueryClient, quietMs = BATCH_QUIET_MS, maxMs = BATCH_MAX_MS) {
  const pending = new Set<string>();
  const afterFetch = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let firstAt: number | null = null;

  const fetching = (key: string) => queryClient.isFetching({ queryKey: [key] }) > 0;
  const refetch = (key: string) => void queryClient.invalidateQueries({ queryKey: [key] }, { cancelRefetch: false });

  const unsubscribe = queryClient.getQueryCache().subscribe((e) => {
    if (e.type !== "updated" || (e.action.type !== "success" && e.action.type !== "error")) return;
    const key = String(e.query.queryKey[0]);
    if (!afterFetch.has(key) || fetching(key)) return;
    afterFetch.delete(key);
    refetch(key);
  });

  const flush = () => {
    timer = undefined;
    firstAt = null;
    for (const key of pending) {
      if (fetching(key)) afterFetch.add(key);
      else refetch(key);
    }
    pending.clear();
  };

  return {
    add(keys: Iterable<string>) {
      for (const k of keys) pending.add(k);
      const now = Date.now();
      firstAt ??= now;
      clearTimeout(timer);
      timer = setTimeout(flush, Math.max(0, Math.min(quietMs, firstAt + maxMs - now)));
    },
    stop() {
      clearTimeout(timer);
      unsubscribe();
    },
  };
}
