import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { API_URL } from "./api";
import { useMe } from "./session";

const FOLLOWS = ["jobs", "job", "messages", "day", "my-location"];
const POLL_MS = 20_000;

/**
 * Any change of work or of a group reads what the app shows again; a closed stream is reopened with a
 * backoff. While the stream is not open (refused or down), what the app shows is read again every 20 s.
 */
export function useLive() {
  const qc = useQueryClient();
  const who = useMe();
  useEffect(() => {
    if (!who) return;
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let wait = 1000;
    let stopped = false;
    let poll: ReturnType<typeof setInterval> | undefined;
    const refresh = () => {
      for (const key of FOLLOWS) void qc.invalidateQueries({ queryKey: [key] });
    };
    const polling = (on: boolean) => {
      if (on && !poll) poll = setInterval(refresh, POLL_MS);
      if (!on && poll) {
        clearInterval(poll);
        poll = undefined;
      }
    };
    const connect = () => {
      es = new EventSource(`${API_URL}/stream/ops?staff=${encodeURIComponent(who.id)}`);
      es.onopen = () => {
        wait = 1000;
        polling(false);
      };
      es.onmessage = refresh;
      es.onerror = () => {
        if (!stopped) polling(true);
        if (stopped || es?.readyState !== EventSource.CLOSED) return;
        retry = setTimeout(connect, wait);
        wait = Math.min(wait * 2, 30_000);
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      polling(false);
      es?.close();
    };
  }, [who, qc]);
}
