import type { SignInPerson } from "@stayfix/contracts";
import { useSyncExternalStore } from "react";

export type Me = SignInPerson;

const KEY = "stayfix.field.me";
const listeners = new Set<() => void>();

function stored(): Me | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Me) : null;
  } catch {
    return null;
  }
}

let current: Me | null = typeof window === "undefined" ? null : stored();

export const me = () => current;

/** A cleaner or a technician: the api answers them only about their own jobs. */
export const isExternal = (m: Pick<Me, "type"> | null) => m?.type === "Cleaner" || m?.type === "Technician";

/** `?staff=<person id>` in the address signs in as that person once the list is read. */
export const askedFor = () => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("staff"));

export function signIn(next: Me | null) {
  current = next;
  if (askedFor()) {
    const url = new URL(window.location.href);
    url.searchParams.delete("staff");
    window.history.replaceState(window.history.state, "", url);
  }
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage refused (a private window): signed in for this page only.
  }
  for (const l of listeners) l();
}

/** Runs `fn` whenever a different person signs in or out. */
export function onSwitch(fn: () => void): () => void {
  let last = current?.id ?? null;
  const l = () => {
    const now = current?.id ?? null;
    if (now !== last) fn();
    last = now;
  };
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useMe(): Me | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
    () => current,
  );
}
