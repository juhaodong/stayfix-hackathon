import { FIXIE_ACTIVITY_EVENT, FixieActivity, type StaffStreamEvent } from "@stayfix/contracts";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { hearFixie } from "./fixie-activity";
import { queriesFor } from "./invalidation";
import { createRefetchBatch } from "./refetch-batch";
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


/** The open stream is held by another process than the one the api answers from now. Unknown either way: not stale. */
export const staleStream = (streamBoot: string | null, apiBoot: string | null) => !!streamBoot && !!apiBoot && streamBoot !== apiBoot;

/**
 * Follow /stream/ops: refetch what changed, once per burst (`createRefetchBatch`). Mount once.
 * The browser retries a dropped stream by itself, but gives up for good after an HTTP error: then
 * this opens a new one, waiting longer each time (1 s, 2 s, 4 s … 30 s).
 */
/** How often the console asks the api which process answers now (`GET /health`'s `boot`), while shown. */
const BOOT_CHECK_MS = 30_000;

export function useOpsStream(queryClient: QueryClient) {
  useEffect(() => {
    if (FIXTURES) return;
    const batch = createRefetchBatch(queryClient);
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let wait = 1000;
    let es: EventSource | null = null;
    let stopped = false;
    /** The process that holds the open stream, from its heartbeat. */
    let streamBoot: string | null = null;
    const connect = () => {
      // An EventSource cannot send x-staff-id: the api hears who is watching from `staff` (a partner gets only their own events).
      streamBoot = null;
      es = new EventSource(`${API_URL}/stream/ops?staff=${encodeURIComponent(ME.id)}`);
      es.addEventListener("ping", (msg) => {
        streamBoot = (msg as MessageEvent<string>).data || null;
      });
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
          if (event.role === "guest") batch.add(["board-cases"]);
          return;
        }
        batch.add(queriesFor(event.type, refs));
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
    // A stream can stay open on a server process that no longer gets the news (an older deploy keeps
    // its connections): when the api answers from another process than the stream's, the stream is
    // opened again and everything is read again.
    const check = setInterval(async () => {
      if (stopped || document.visibilityState !== "visible" || es?.readyState !== EventSource.OPEN) return;
      const now = await fetch(`${API_URL}/health`)
        .then((r) => r.json() as Promise<{ boot?: string }>)
        .then((h) => h.boot ?? null)
        .catch(() => null);
      if (!staleStream(streamBoot, now) || stopped) return;
      es.close();
      connect();
      void queryClient.invalidateQueries(undefined, { cancelRefetch: false });
    }, BOOT_CHECK_MS);
    return () => {
      stopped = true;
      clearInterval(check);
      batch.stop();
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
