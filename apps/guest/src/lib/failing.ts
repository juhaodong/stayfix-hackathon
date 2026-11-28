import { useEffect, useRef, useState } from "react";

import { isUnreachable } from "./api";

/** A failure is said after two failed tries or this long: one failed 15-second poll is no news. */
export const SAY_AFTER_MS = 5_000;
export const failureShown = (failures: number, since: number | null, now: number) => failures >= 2 || (since !== null && now - since >= SAY_AFTER_MS);

/**
 * One read's failure: `failing` from its first failed try and sticky until it succeeds (so
 * "Try again" never flashes the loading state), `shown` after two failed tries or SAY_AFTER_MS, `since`
 * its last success (what is on screen is from then).
 */
export function useReadFailure(q: { failureCount: number; failureReason: unknown; dataUpdatedAt: number }) {
  const since = useRef<number | null>(null);
  const okAt = useRef(q.dataUpdatedAt);
  const [, bump] = useState(0);
  if (q.dataUpdatedAt !== okAt.current) {
    okAt.current = q.dataUpdatedAt;
    since.current = null;
  }
  if (q.failureCount > 0 && isUnreachable(q.failureReason) && since.current === null) since.current = Date.now();
  const failing = since.current !== null;
  useEffect(() => {
    if (!failing) return;
    const t = setTimeout(() => bump((n) => n + 1), SAY_AFTER_MS);
    return () => clearTimeout(t);
  }, [failing]);
  return { failing, shown: failing && failureShown(q.failureCount, since.current, Date.now()), since: q.dataUpdatedAt };
}
