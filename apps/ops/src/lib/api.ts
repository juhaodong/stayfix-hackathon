import type { BoardQuery, TeamKind } from "@stayfix/contracts";

import { isUnreachable, markFailed, markReached, serverDown } from "./reach";

export const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3000";
/** The guest app's start page: `VITE_GUEST_URL`, else the deployed one beside a deployed console, else the local dev server. */
export const GUEST_APP_URL: string =
  import.meta.env.VITE_GUEST_URL ?? (typeof window !== "undefined" && window.location.hostname.endsWith(".vercel.app") ? "https://stayfix-guest.vercel.app" : "http://localhost:5173");

/**
 * `VITE_FIXTURES=1` answers every read from `src/fixtures` instead of the api (for building and
 * reviewing screens before an endpoint exists, and for screenshots). `?fixture=calm|empty|loading|offline`
 * on the first load picks another scenario for this tab.
 */
export const FIXTURES = import.meta.env.VITE_FIXTURES === "1";
// The same refusal at start as in vite.config.ts: a production bundle built some other way never answers from fixtures.
if (FIXTURES && import.meta.env.PROD && import.meta.env.VITE_ALLOW_FIXTURES_IN_PROD !== "1")
  throw new Error("This console was built with VITE_FIXTURES=1 for production. Rebuild without it.");
/** `design-<screen>`: the sample data of one design screen (`src/fixtures/design/<screen>.ts`). */
export type FixtureScenario = "default" | "calm" | "empty" | "loading" | "offline" | "nomodel" | `design-${string}`;
const SCENARIO_KEY = "stayfix-ops-fixture";
function fixtureScenario(): FixtureScenario {
  const asked = new URLSearchParams(window.location.search).get("fixture");
  if (asked) sessionStorage.setItem(SCENARIO_KEY, asked);
  const s = sessionStorage.getItem(SCENARIO_KEY);
  if (s?.startsWith("design-")) return s as FixtureScenario;
  return s === "calm" || s === "empty" || s === "loading" || s === "offline" || s === "nomodel" ? s : "default";
}
export const FIXTURE_SCENARIO: FixtureScenario = FIXTURES ? fixtureScenario() : "default";

/**
 * Who uses the console, and what they should see first. Mock sign-in (no auth at the hackathon):
 * the user menu switches between them, the page reloads, and every request carries the person.
 * - guest comms: guests waiting and their own work;
 * - ops lead: everything that's late, unowned or waiting for a decision;
 * - a partner manager (Verwalter): only the apartments their company manages.
 */
export type Persona = {
  id: string;
  name: string;
  role: string;
  /** Their team's kind, for "My team". */
  team: TeamKind | null;
  /** A partner sees only this manager's apartments, cases and guests. */
  scope: string | null;
  org: string;
};
export const PERSONAS: Persona[] = [
  { id: "80204b2637f39f058f9823c3", name: "Lena Hartmann", role: "Guest Communication", team: "guest_communication", scope: null, org: "Arbio" },
  { id: "8f743b3dd2a2a18bd68c8663", name: "Jonas Albrecht", role: "Property Manager Berlin", team: "property_management", scope: null, org: "Arbio" },
  { id: "326e4d325e96b1ed479694dd", name: "Priya Menon", role: "Guest Experience", team: "guest_experience", scope: null, org: "Arbio" },
  // Field Ops Berlin: takes, times, holds and finishes jobs in the case's group.
  { id: "ee1603d1d91df0af67ac0065", name: "Sophie Wendt", role: "Field Ops Berlin", team: "property_management", scope: null, org: "Arbio" },
  // A cleaner of the cleaning partner: an external partner, sees only the jobs given to her.
  { id: "85ff793cc76fd28735c18e50", name: "Olena Shevchenko", role: "Cleaner, CleanCrew Berlin", team: "cleaning", scope: null, org: "CleanCrew Berlin" },
];
const PERSONA_KEY = "stayfix-ops-persona";
const stored = typeof localStorage === "undefined" ? null : localStorage.getItem(PERSONA_KEY);
export const ME: Persona = PERSONAS.find((p) => p.id === stored) ?? PERSONAS[0]!;
export function switchPersona(id: string) {
  localStorage.setItem(PERSONA_KEY, id);
  window.location.assign("/");
}

/** The board query for the signed-in person: their team for "My team", and a partner's own apartments only. */
export function boardQueryFor(scope: BoardQuery["scope"]): BoardQuery {
  return { scope, ...(ME.team ? { team: ME.team } : {}), ...(ME.scope ? { manager: ME.scope } : {}) };
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

/**
 * What the api said when it refused; `status` 0 means it was not reached at all. `body` is the
 * whole error body, for what else it carries (a 422's `problems`, a 409's rewritten `proposal`).
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: Record<string, unknown> | null = null,
  ) {
    super(message);
  }
}
/** A read that failed on our side, said for itself; the whole server: CANT_REACH. */
export const DID_NOT_LOAD = "This did not load.";
export const CANT_REACH = "Can't reach the server.";
export const isNoConnection = (e: unknown) => e instanceof ApiError && e.status === 0;

/** Retry what may pass next time (no connection, a 5xx); a 4xx will say the same again. */
export const retryUnlessRefused = (count: number, e: Error) => count < 3 && !(e instanceof ApiError && e.status >= 400 && e.status < 500);

/**
 * For the reads a screen cannot do without (the board, a case, its room): try again for as long as
 * it fails on our side, with a backoff (`retryDelay` in lib/reach.ts), never on a 4xx.
 */
export const retryWhileUnreachable = (_count: number, e: Error) => isUnreachable(e);

/** What did not happen, in two forms: the api refused it, or we do not know. */
export type Outcome = { not: string; unsure: string };
const ANY: Outcome = { not: "That did not go through.", unsure: "We could not confirm that it went through." };

/**
 * What to say when an action failed. "… was not …" only for the api's own refusal (a 4xx),
 * followed by the api's reason: "The job was not added. Fill in a title." Every failure of ours or of
 * the network (no answer, any 5xx) is "We could not confirm that the job was added. Try again.": an
 * answer that is not a refusal tells nothing about whether the change happened (a commit may answer
 * 500). The caller reads the screen's data again before the line settles (`settleUnsure`). Never an
 * exception's own text.
 */
export function actionFailed(e: unknown, what: Outcome = ANY): string {
  if (refused(e)) return `${what.not} ${reasonSentence((e as ApiError).message)}`;
  return `${what.unsure} Try again.`;
}
/**
 * The line for a failed action, once it is settled: a refusal is said at once; any other
 * failure first reads the screen's data again (`isThere`), and when the change is there after all,
 * there is no line (null).
 */
export async function settledLine(e: unknown, what: Outcome, isThere?: () => Promise<boolean>): Promise<string | null> {
  if (refused(e) || !isThere) return actionFailed(e, what);
  return (await isThere().catch(() => false)) ? null : actionFailed(e, what);
}

/** Whether this person is in the room now, read again. */
export const inRoomNow = async (conversationId: string, id: string) =>
  ((await api<{ members?: { id: string }[] }>(`/conversations/${conversationId}`)).members ?? []).some((m) => m.id === id);

/**
 * A refusal's reason as a sentence of its own: the api's validation answer ("Invalid input")
 * is one fixed sentence, and every reason ends with a full stop.
 */
export function reasonSentence(reason: string): string {
  const r = reason.trim();
  if (!r || /^invalid input\b/i.test(r)) return "Check what you entered.";
  return /[.!?…]$/.test(r) ? r : `${r}.`;
}

/** A definite answer: the api refused, nothing changed. */
export const refused = (e: unknown) => e instanceof ApiError && e.status >= 400 && e.status < 500;

/**
 * An Idempotency-Key belongs to one act of a person: made at random when they click, sent
 * again only by that failed action's own "Try again", dropped at any definite answer (a success or a
 * refusal). The api keeps only answers of changes that happened.
 */
export const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/**
 * One act per action: the key of an action is kept by what it asks (`act`: its kind, target
 * and body) until it has a definite answer (a success or a refusal: `endAct`), so the next click of
 * the same action after "We could not confirm…" is the same act, and the api answers it with the
 * first answer instead of doing it twice. Another body is another act.
 */
const acts = new Map<string, string>();
export const keyOfAct = (act: string) => {
  let key = acts.get(act);
  if (!key) acts.set(act, (key = newKey()));
  return key;
};
export const endAct = (act: string) => void acts.delete(act);

/**
 * The server's clock minus ours, from the newest answer's Date header. A lower bound: a Date
 * header has whole seconds and the answer took time to arrive, so a moment of ours put on the
 * server's clock with it is never later than it was there. A read-back compares what the server
 * stored with the server's own time of the click, never with this browser's clock.
 */
let serverOffset: number | null = null;
const noteServerTime = (res: Response) => {
  const t = Date.parse(res.headers.get("date") ?? "");
  if (!Number.isNaN(t)) serverOffset = t - Date.now();
};
/** A moment of this browser (`Date.now()` at a click) on the server's clock, at the latest; null before any dated answer. */
export const onServerClock = (ms: number) => (serverOffset === null ? null : ms + serverOffset);

/** `key`: the act this change belongs to; without one, every call is its own act. */
export type ApiInit = RequestInit & { key?: string };

export async function api<T>(path: string, init?: ApiInit): Promise<T> {
  if (FIXTURES) {
    const { fixtureRequest } = await import("./fixture-api");
    return fixtureRequest<T>(path, init);
  }
  const method = (init?.method ?? "GET").toUpperCase();
  const { key, ...rest } = init ?? {};
  const change = method !== "GET" && method !== "HEAD";
  const res = await fetch(`${API_URL}${path}`, {
    ...rest,
    headers: { "content-type": "application/json", "x-staff-id": ME.id, "x-staff-name": ME.name, ...(change ? { "idempotency-key": key ?? newKey() } : {}), ...init?.headers },
  }).catch((err: unknown) => {
    // Cancelled by the page (a query no longer wanted): no answer, and not a failure of the server.
    if (init?.signal?.aborted) throw err;
    const e = new ApiError(0, CANT_REACH);
    markFailed(e);
    throw e;
  });
  noteServerTime(res);
  if (!res.ok) {
    // The api's one error body: { error: { code, message, issues?, … } }. `body` is that `error`.
    const json = await res.json().catch(() => null);
    const body = json && typeof json === "object" && (json as { error?: unknown }).error && typeof (json as { error: unknown }).error === "object" ? ((json as { error: Record<string, unknown> }).error) : null;
    const message = body?.message;
    const e = new ApiError(
      res.status,
      // A 5xx is ours: said in plain words, whatever the server's body says.
      res.status >= 500 ? (serverDown({ status: res.status }) ? CANT_REACH : DID_NOT_LOAD) : typeof message === "string" ? message : `${res.status} ${res.statusText}`,
      body,
    );
    // A proxy's 502/503/504: the server is not there. Our own 500: this request failed, the server answered.
    if (serverDown(e)) markFailed(e);
    else markReached();
    throw e;
  }
  markReached();
  // 204 No Content (a delete, "Done tracing"): nothing to read.
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const send = <T>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown, key?: string) =>
  api<T>(path, { method, key, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
