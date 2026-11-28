import { useSyncExternalStore } from "react";

import { ME } from "./api";

/**
 * When the signed-in person last had a group open, per conversation, kept in this browser.
 * The api gives each row the times others wrote after the viewer's own last message; what is newer
 * than the time they last looked is unread.
 */
const KEY = `stayfix-ops-seen:${ME.id}`;
let seen: Record<string, string> = read();
const listeners = new Set<() => void>();

function read(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

export function markSeen(conversationId: string, at = new Date().toISOString()) {
  if ((seen[conversationId] ?? "") >= at) return;
  seen = { ...seen, [conversationId]: at };
  try {
    localStorage.setItem(KEY, JSON.stringify(seen));
  } catch {
    // storage blocked: the count stays for this tab only
  }
  for (const l of listeners) l();
}

export function useSeen(): Record<string, string> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => seen,
  );
}

/** How many of these times are newer than when the viewer last looked. */
export const unreadCount = (unreadAt: string[] | undefined, lastSeen: string | undefined) => (unreadAt ?? []).filter((t) => !lastSeen || t > lastSeen).length;
