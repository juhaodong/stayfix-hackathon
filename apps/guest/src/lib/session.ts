import type { GuestSession } from "@stayfix/contracts";
import { queryOptions } from "@tanstack/react-query";
import { api, retryDelay, retryWhileUnreachable, setGuestToken } from "./api";

const KEY = "stayfix.demo-target";

/**
 * Which stay the demo shows: `?r=<reservation id>` (the demo's sign-in), remembered for the tab so
 * links inside the app keep it. Null before one was chosen: the start page then offers one.
 */
export function demoTarget(): { reservationId: string } | null {
  const fromUrl = new URLSearchParams(window.location.search).get("r");
  try {
    if (fromUrl) sessionStorage.setItem(KEY, fromUrl);
    const saved = sessionStorage.getItem(KEY);
    if (saved && saved.startsWith("rsv-")) return { reservationId: saved };
  } catch {
    // storage blocked: fall through
  }
  return fromUrl?.startsWith("rsv-") ? { reservationId: fromUrl } : null;
}

/** Back to the start page: this tab forgets its stay. */
export function leaveStay() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // storage blocked: nothing kept
  }
  window.location.assign("/start");
}

/** Into a stay: the app opens on its reservation page. */
export const enterStay = (reservationId: string) => window.location.assign(`/?r=${encodeURIComponent(reservationId)}`);

/** The number to call from the last successful load (an urgent problem was open), for when we cannot connect. */
const CALL_US = "stayfix.call-us";
export function lastCallUs(): string | null {
  try {
    return sessionStorage.getItem(CALL_US);
  } catch {
    return null;
  }
}
function keepCallUs(session: GuestSession | null) {
  try {
    const phone = session?.stay.activeCase?.callUs;
    if (phone) sessionStorage.setItem(CALL_US, phone);
    else sessionStorage.removeItem(CALL_US);
  } catch {
    // storage blocked: nothing kept
  }
}

async function loadSession(): Promise<GuestSession | null> {
  const session = await readSession();
  keepCallUs(session);
  return session;
}

async function readSession(): Promise<GuestSession | null> {
  const target = demoTarget();
  if (!target) return null;
  try {
    const session = await api<GuestSession>("/guest/session", { method: "POST", body: JSON.stringify(target) });
    setGuestToken(session);
    return session;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("404")) return null;
    throw err;
  }
}

/** New tokens now (the tab came back, a call is about to open): the session read again. */
export const renewGuestTokens = (): Promise<unknown> => readSession().catch(() => null);

export const sessionQuery = queryOptions({
  queryKey: ["guest-session", demoTarget()],
  queryFn: loadSession,
  staleTime: 10_000,
  // The home banner shows the case status; keep it fresh without its own stream.
  refetchInterval: 15_000,
  // While the server cannot be reached it keeps trying (2 s, 4 s … 30 s); "nobody lives here" is an answer.
  retry: retryWhileUnreachable,
  retryDelay,
});
