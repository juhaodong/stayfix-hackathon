import type { GuestSession } from "@stayfix/contracts";
import { queryOptions } from "@tanstack/react-query";
import { api, retryDelay, retryWhileUnreachable } from "./api";

const KEY = "stayfix.demo-target";

/**
 * Which stay the demo shows: `?unit=LST-7304` (the guest in house) or `?r=<the booking's number>`.
 * Remembered for the tab, so links inside the app keep it.
 */
export function demoTarget(): { unitCode?: string; reservationCode?: string } {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get("r") ? { reservationCode: params.get("r")! } : params.get("unit") ? { unitCode: params.get("unit")! } : null;
  try {
    if (fromUrl) sessionStorage.setItem(KEY, JSON.stringify(fromUrl));
    const saved = sessionStorage.getItem(KEY);
    if (saved) return JSON.parse(saved) as ReturnType<typeof demoTarget>;
  } catch {
    // storage blocked: fall through
  }
  return fromUrl ?? { unitCode: "LST-7304" };
}

/** apartment code → the reservation this tab found for that apartment's link. */
const FOUND = "stayfix.stay-for-apartment";

function found(): Record<string, string> {
  try {
    return JSON.parse(sessionStorage.getItem(FOUND) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

function remember(unitCode: string, reservationCode: string | null) {
  try {
    const all = found();
    if (reservationCode) all[unitCode] = reservationCode;
    else delete all[unitCode];
    sessionStorage.setItem(FOUND, JSON.stringify(all));
  } catch {
    // storage blocked: nothing to remember
  }
}

/**
 * The stay for this tab, or null when nobody is staying in the apartment the link names.
 *
 * One guest per link: what this tab found is remembered per apartment, never as "the last
 * guest". The api answers with the apartment's guest in house; with nobody in house, with the stay
 * this tab found for that same apartment only if that guest was moved out of it and is still
 * staying (the link still names the old apartment).
 */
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
  const post = (body: object) => api<GuestSession>("/guest/session", { method: "POST", body: JSON.stringify(body) });
  if (!target.unitCode) return post(target);
  const before = found()[target.unitCode];
  try {
    const session = await post({ unitCode: target.unitCode, ...(before ? { reservationCode: before } : {}) });
    remember(target.unitCode, session.stay.reservation.code);
    return session;
  } catch (err) {
    if (!(err instanceof Error) || !err.message.startsWith("404")) throw err;
    remember(target.unitCode, null);
    return null;
  }
}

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
