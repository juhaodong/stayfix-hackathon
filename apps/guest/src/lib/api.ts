export const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3000";

/** The guest-session tokens of the stay on screen; every session load (every 15 s) renews both. */
let guestToken = "";
let urlToken = "";
export const setGuestToken = (session: { token: string; urlToken: string }) => {
  guestToken = session.token;
  urlToken = session.urlToken;
};
export const guestHeaders = (): Record<string, string> => (guestToken ? { "x-guest-token": guestToken } : {});
/** For what cannot send headers (an EventSource, an `<img>`, a WebSocket): the short-lived URL token as `gt`. */
export const withGuestToken = (url: string) => (urlToken ? `${url}${url.includes("?") ? "&" : "?"}gt=${encodeURIComponent(urlToken)}` : url);

/** A refused or failed request. `status` 0: the server was not reached. The message starts with the status ("404 …"). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The api's own words from its error body (`{ error: { message } }`), when it sent them. */
    readonly said: string | null = null,
  ) {
    super(message);
  }
}

const saidIn = (body: string): string | null => {
  try {
    const m = (JSON.parse(body) as { error?: { message?: unknown } }).error?.message;
    return typeof m === "string" ? m : null;
  } catch {
    return null;
  }
};

/** Not reached, or a 5xx: may pass next time. A 404 (nobody lives in the apartment) is an answer. */
export const isUnreachable = (e: unknown) => e instanceof ApiError && (e.status === 0 || e.status >= 500);
/** Try again while the server cannot be reached, never on a 4xx. */
export const retryWhileUnreachable = (_count: number, e: Error) => isUnreachable(e);
/** 2 s, 4 s, 8 s … at most 30 s. */
export const retryDelay = (attempt: number) => Math.min(2000 * 2 ** attempt, 30_000);

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...guestHeaders(), ...init?.headers },
  }).catch(() => {
    throw new ApiError(0, "0 not reached");
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new ApiError(res.status, `${res.status} ${body}`, saidIn(body));
  }
  return (await res.json()) as T;
}
