import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/**
 * Whether the api answers.
 *
 * Three kinds of failure, told apart by status:
 * - **the server as a whole cannot be reached** (`serverDown`): no connection, a timeout, a proxy's
 *   502/503/504. Said once for the whole console ("Can't reach the server.") and, when it answers
 *   again, what failed or is stale is fetched again (`refetchOnBack`).
 * - **one request failed** (any other 5xx, our own 500): said for that read or action only ("This did
 *   not load."). It changes nothing global: other screens keep working.
 * - **an answer** (a 4xx: 404 "not there", 409 "already decided"): never retried, never a failure.
 *
 * For an action, what we know: our own 500 or 503 means the change was rolled back ("The job was not
 * added."); no answer, a 502 or a 504 means we do not know (`outcomeUnknown`: "We could not confirm
 * that the job was added.").
 */
const statusOf = (e: unknown): number | null => {
  const s = (e as { status?: unknown } | null)?.status;
  return typeof s === "number" ? s : null;
};

/** Not reached, or a 5xx: may pass next time. */
export const isUnreachable = (e: unknown): boolean => {
  const s = statusOf(e);
  return s !== null && (s === 0 || s >= 500);
};
/** The server as a whole is not there: no connection, a timeout, a proxy's 502/503/504. */
export const serverDown = (e: unknown): boolean => {
  const s = statusOf(e);
  return s === 0 || s === 502 || s === 503 || s === 504;
};
/** Whether an action happened is not known: no answer, a 502 or a 504 (the request may have been done). */
export const outcomeUnknown = (e: unknown): boolean => {
  const s = statusOf(e);
  return s === 0 || s === 502 || s === 504;
};

/** How long a read waits before trying again: 2 s, 4 s, 8 s … at most 30 s. */
export const retryDelay = (attempt: number) => Math.min(2000 * 2 ** attempt, 30_000);

/** A failure is said after two failed tries or this long, whichever comes first: one failed poll is no news. */
export const SAY_AFTER_MS = 5_000;
/** Said after two failed tries, or once it has lasted SAY_AFTER_MS. */
export const failureShown = (failures: number, since: number | null, now: number) => failures >= 2 || (since !== null && now - since >= SAY_AFTER_MS);

type State = {
  /** The server as a whole cannot be reached, and how many requests failed so in a row. */
  down: boolean;
  downFailures: number;
  /** When the server went down, or the stream: the screens were current until then. */
  downAt: number | null;
  /** The live stream has been down for more than SAY_AFTER_MS. */
  streamDown: boolean;
  /** The last moment anything was known to be current: the last answer, or the stream going down. */
  currentAt: number;
  /** Bumped by a timer so a failure is said once it has lasted SAY_AFTER_MS. */
  tick: number;
};
let state: State = { down: false, downFailures: 0, downAt: null, streamDown: false, currentAt: Date.now(), tick: 0 };
let lastAnswer = Date.now();
let streamWentDown: number | null = null;
const listeners = new Set<() => void>();
const backs = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};
let downTimer: ReturnType<typeof setTimeout> | undefined;
let streamTimer: ReturnType<typeof setTimeout> | undefined;

/** A request failed. Only "the server as a whole" (`serverDown`) is global; a route's 500 is not. */
export function markFailed(e: unknown) {
  if (!serverDown(e)) return;
  if (!state.down) {
    downTimer = setTimeout(() => set({ tick: state.tick + 1 }), SAY_AFTER_MS);
    set({ down: true, downFailures: 1, downAt: Date.now(), currentAt: Math.max(lastAnswer, streamWentDown ?? 0) });
  } else set({ downFailures: state.downFailures + 1 });
}

/** The server answered (any status below 500, or a route's own 500: it is there). */
export function markReached() {
  lastAnswer = Date.now();
  if (!state.down) return;
  clearTimeout(downTimer);
  set({ down: false, downFailures: 0, downAt: null });
  backs.forEach((b) => b());
}

/** The live stream dropped: after SAY_AFTER_MS without it, the console says it may be out of date. */
export function markStreamDown() {
  if (streamWentDown === null) streamWentDown = Date.now();
  streamTimer ??= setTimeout(() => set({ streamDown: true, currentAt: Math.max(lastAnswer, streamWentDown ?? 0) }), SAY_AFTER_MS);
}

/** The live stream is back and what it missed was fetched again: the line goes. */
export function markStreamUp() {
  clearTimeout(streamTimer);
  streamTimer = undefined;
  streamWentDown = null;
  if (state.streamDown) set({ streamDown: false });
}

/** Run when the server answers again after failing. */
export function onBack(f: () => void): () => void {
  backs.add(f);
  return () => backs.delete(f);
}

/**
 * What to fetch again when the server answers again: only queries that failed or are stale, and
 * without cancelling what is in flight (a request already on its way is not started again).
 */
export function refetchOnBack(qc: QueryClient) {
  return qc.invalidateQueries(
    { predicate: (q) => q.state.status === "error" || q.state.fetchFailureCount > 0 || q.isStale(), refetchType: "active" },
    { cancelRefetch: false },
  );
}

/** The state as it is now, outside React (tests). */
export const readReach = (): State => state;

export function useReach(): State {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );
}

/**
 * The console-wide line: the server or the live stream is down. Said once, at the top of
 * the shell, after two failed tries or SAY_AFTER_MS; `since` is when we last knew the screens were
 * current (the last answer, or the moment the stream went down, whichever is later).
 */
export function useServerLine(): { server: boolean; since: number } | null {
  const r = useReach();
  if (r.down && failureShown(r.downFailures, r.downAt, Date.now())) return { server: true, since: r.currentAt };
  if (r.streamDown) return { server: false, since: r.currentAt };
  return null;
}

/**
 * One read's failure, as a screen says it: `failing` from its first failed try (no data yet:
 * the can't-load state) and sticky until it succeeds again, so "Try again" never flashes the loading
 * state; `shown` after two failed tries or SAY_AFTER_MS (data on screen: the not-updated line); `since`
 * when the read first failed (the screen was current until then, the stream keeping it so).
 */
export function useReadFailure(q: { failureCount: number; failureReason: unknown; dataUpdatedAt: number }) {
  const failingNow = q.failureCount > 0 && isUnreachable(q.failureReason);
  const since = useRef<number | null>(null);
  const succeededAt = useRef(q.dataUpdatedAt);
  const [, bump] = useState(0);
  if (q.dataUpdatedAt !== succeededAt.current) {
    succeededAt.current = q.dataUpdatedAt;
    since.current = null;
  }
  if (failingNow && since.current === null) since.current = Date.now();
  const failing = since.current !== null;
  useEffect(() => {
    if (!failing) return;
    const t = setTimeout(() => bump((n) => n + 1), SAY_AFTER_MS);
    return () => clearTimeout(t);
  }, [failing]);
  return {
    failing,
    shown: failing && failureShown(q.failureCount, since.current, Date.now()),
    since: since.current ?? q.dataUpdatedAt,
    /** The reason this read cannot be done: the whole server, or this read alone. */
    serverDown: serverDown(q.failureReason),
  };
}
