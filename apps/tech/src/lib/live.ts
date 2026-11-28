import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { API_URL } from "./api";
import { useMe } from "./session";

const FOLLOWS = ["jobs", "job", "messages", "day", "my-location"];

/** Any change of work or of a group reads what the app shows again; a closed stream is reopened with a backoff. */
export function useLive() {
  const qc = useQueryClient();
  const who = useMe();
  useEffect(() => {
    if (!who) return;
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let wait = 1000;
    let stopped = false;
    const connect = () => {
      es = new EventSource(`${API_URL}/stream/ops?staff=${encodeURIComponent(who.id)}`);
      es.onopen = () => {
        wait = 1000;
      };
      es.onmessage = () => {
        for (const key of FOLLOWS) void qc.invalidateQueries({ queryKey: [key] });
      };
      es.onerror = () => {
        if (stopped || es?.readyState !== EventSource.CLOSED) return;
        retry = setTimeout(connect, wait);
        wait = Math.min(wait * 2, 30_000);
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      es?.close();
    };
  }, [who, qc]);
}
