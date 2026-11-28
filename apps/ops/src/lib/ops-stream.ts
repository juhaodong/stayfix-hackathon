import { FIXIE_ACTIVITY_EVENT, FixieActivity, type StaffStreamEvent } from "@stayfix/contracts";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { hearFixie } from "./fixie-activity";
import { queriesFor } from "./invalidation";
import { API_URL, FIXTURE_SCENARIO, FIXTURES, ME } from "./api";
import { markStreamDown, markStreamUp } from "./reach";

/** "connecting" until the first open; "offline" once the stream dropped (the board says so). */
type Live = "connecting" | "live" | "offline";
let live: Live = FIXTURES ? (FIXTURE_SCENARIO === "offline" ? "offline" : "live") : "connecting";
const listeners = new Set<() => void>();
const setLive = (v: Live) => {
  if (v === live) return;
  live = v;
  listeners.forEach((l) => l());
};
export function useOpsLive(): Live {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => live,
  );
}


/**
 * Follow /stream/ops: refetch what changed, batched (one escalation is ~6 events). Mount once.
 * The browser retries a dropped stream by itself, but gives up for good after an HTTP error: then
 * this opens a new one, waiting longer each time (1 s, 2 s, 4 s … 30 s).
 */
const RENEW_MS = 5 * 60_000;

export function useOpsStream(queryClient: QueryClient) {
  useEffect(() => {
    if (FIXTURES) return;
    const pending = new Set<string>();
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let wait = 1000;
    let es: EventSource | null = null;
    let stopped = false;
    const flush = () => {
      // A board read under way may predate the news (alerts read it): it is cancelled and read again.
      for (const key of pending) void queryClient.invalidateQueries({ queryKey: [key] }, { cancelRefetch: key === "board-cases" });
      pending.clear();
      flushTimer = undefined;
    };
    const connect = () => {
      // An EventSource cannot send x-staff-id: the api hears who is watching from `staff` (a partner gets only their own events).
      es = new EventSource(`${API_URL}/stream/ops?staff=${encodeURIComponent(ME.id)}`);
      es.onopen = () => {
        // Catch up after a reconnect; the "Not updated since" line goes once that is in.
        if (live === "offline") void queryClient.invalidateQueries(undefined, { cancelRefetch: false }).finally(markStreamUp);
        else markStreamUp();
        wait = 1000;
        setLive("live");
      };
      es.onerror = () => {
        setLive("offline");
        markStreamDown();
        if (es?.readyState !== EventSource.CLOSED || stopped) return;
        retryTimer = setTimeout(connect, wait);
        wait = Math.min(wait * 2, 30_000);
      };
      es.onmessage = (msg) => {
        const { event, refs } = JSON.parse(msg.data) as StaffStreamEvent;
        // A message got its English: only that room's thread, and the board when it quotes the guest.
        if (event.type === "message.translated") {
          void queryClient.invalidateQueries({ queryKey: ["messages", event.conversationId] }, { cancelRefetch: false });
          if (event.role === "guest") pending.add("board-cases");
          flushTimer ??= setTimeout(flush, 150);
          return;
        }
        queriesFor(event.type, refs).forEach((k) => pending.add(k));
        flushTimer ??= setTimeout(flush, 150);
      };
      // Fixie working on a team-only "@Fixie" in a room: a named event, not a domain event.
      // The room shows it; once the answer is stored the thread is read at once.
      es.addEventListener(FIXIE_ACTIVITY_EVENT, (msg) => {
        const said = FixieActivity.safeParse(JSON.parse((msg as MessageEvent<string>).data));
        if (!said.success) return;
        hearFixie(said.data);
        if (said.data.state === "answered") void queryClient.invalidateQueries({ queryKey: ["messages", said.data.conversationId] });
      });
    };
    connect();
    // A stream can stay open on a server instance that no longer gets the news (an old revision
    // after a deploy keeps its connections): it is renewed every few minutes, and read again then.
    const renew = setInterval(() => {
      if (stopped || es?.readyState !== EventSource.OPEN) return;
      es.close();
      connect();
      void queryClient.invalidateQueries({ queryKey: ["messages"] }, { cancelRefetch: false });
      void queryClient.invalidateQueries({ queryKey: ["board-cases"] }, { cancelRefetch: false });
    }, RENEW_MS);
    return () => {
      stopped = true;
      clearInterval(renew);
      clearTimeout(flushTimer);
      clearTimeout(retryTimer);
      es?.close();
    };
  }, [queryClient]);
}

/** How often what says "N minutes ago", "late since" or "due in" is asked for again without an event. */
const CLOCK_REFRESH_MS = 60_000;

/**
 * The board's and the open case's sentences carry the time ("Asked 19 minutes ago", "late since
 * 01:30"): the api writes them when they are fetched, and with no event nothing fetches them again.
 * About once a minute while the tab is visible, and once when it becomes visible again, the board
 * and the case shown are refetched in the background. The data is swapped in place: nothing
 * shows loading, the scroll stays, and what is typed in a room lives outside the queries
 * (`lib/compose.ts`). Mount once.
 */
export function useClockRefresh(queryClient: QueryClient) {
  useEffect(() => {
    if (FIXTURES) return;
    let last = Date.now();
    const refresh = () => {
      last = Date.now();
      for (const key of ["board-cases", "jobs", "case"]) void queryClient.invalidateQueries({ queryKey: [key], refetchType: "active" }, { cancelRefetch: false });
    };
    const tick = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, CLOCK_REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - last >= CLOCK_REFRESH_MS) refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [queryClient]);
}
