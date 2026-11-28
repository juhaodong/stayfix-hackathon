export const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3000";

/** Mock sign-in: the chosen owner travels as headers, so the api records decisions as theirs. */
export type SignedIn = { id: string; name: string };

/** What the api said when it refused; `status` 0: no answer at all (no connection, a timeout). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const statusOf = (e: unknown) => (e instanceof ApiError ? e.status : null);
/** Ours (no answer, a 5xx): may pass next time. A 4xx (404 not yours, 409 already decided) is an answer. */
export const isUnreachable = (e: unknown) => {
  const s = statusOf(e);
  return s !== null && (s === 0 || s >= 500);
};
/** Whether a change happened is not known: no answer, a timeout, a 502 or a 504. Our own 500/503: rolled back. */
export const outcomeUnknown = (e: unknown) => {
  const s = statusOf(e);
  return s === 0 || s === 502 || s === 504;
};

/** For the overview: try again while it fails on our side, never on a 4xx. */
export const retryWhileUnreachable = (_count: number, e: Error) => isUnreachable(e);
/** 2 s, 4 s, 8 s … at most 30 s. */
export const retryDelay = (attempt: number) => Math.min(2000 * 2 ** attempt, 30_000);
/** A failure is said after two failed tries or this long: one failed poll is no news. */
export const SAY_AFTER_MS = 5_000;
export const failureShown = (failures: number, since: number | null, now: number) => failures >= 2 || (since !== null && now - since >= SAY_AFTER_MS);

/**
 * An Idempotency-Key belongs to one act of the owner: made at random when they click, sent
 * again only by that failed decision's own "Try again", dropped at any definite answer (a success or a
 * refusal). The api keeps only answers of changes that happened.
 */
export const newKey = () => crypto.randomUUID();
/** A refusal's reason as a sentence of its own: "Invalid input" is one fixed sentence; every reason ends with a full stop. */
export function reasonSentence(reason: string): string {
  const r = reason.trim();
  if (!r || /^invalid input\b/i.test(r)) return "Check what you entered.";
  return /[.!?…]$/.test(r) ? r : `${r}.`;
}
/** A definite answer: the api refused (404 not yours, 409 already decided), nothing changed. */
export const refused = (e: unknown) => {
  const s = statusOf(e);
  return s !== null && s >= 400 && s < 500;
};

export async function api<T>(path: string, init?: RequestInit & { as?: SignedIn; timeoutMs?: number; key?: string }): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const change = method !== "GET" && method !== "HEAD";
  // A change that has had no answer after `timeoutMs` ends: what happened is then not known.
  const timeout = init?.timeoutMs ? AbortSignal.timeout(init.timeoutMs) : undefined;
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    signal: timeout ?? init?.signal,
    headers: {
      "content-type": "application/json",
      ...(init?.as ? { "x-owner-id": init.as.id, "x-owner-name": init.as.name } : {}),
      // Without a key from the caller, every call is its own act.
      ...(change ? { "idempotency-key": init?.key ?? newKey() } : {}),
      ...init?.headers,
    },
  }).catch(() => {
    throw new ApiError(0, "No answer");
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    // The api's one error body: { error: { code, message, issues? } }.
    const said = (body as { error?: { message?: string } } | null)?.error?.message;
    throw new ApiError(res.status, res.status >= 500 ? "No answer" : (said ?? `${res.status}`));
  }
  return (await res.json()) as T;
}
