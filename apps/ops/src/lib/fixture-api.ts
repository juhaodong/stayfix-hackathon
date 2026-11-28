import { BoardQuery, type Message, type RoomMember } from "@stayfix/contracts";

import { fixtureBoard, NOW } from "@/fixtures/board";
import { copilotFor, DETAILS, LIFT_APPROVED, MESSAGES, moveQuestionFixture, RELOCATION, TICKET_CASE } from "@/fixtures/cases";

import { ApiError, FIXTURE_SCENARIO, ME } from "./api";
import { listOfBoard, viewOfDetail, workOfDetail } from "../fixtures/case-view";

/**
 * `VITE_FIXTURES=1`: the console's requests answered from `src/fixtures`, typed with the contracts.
 *
 * Routes are matched in order: those below, then every `fixtureRoutes` exported by a file in
 * `src/fixtures/` (add a file there to answer more paths; this file does not change). Writes
 * change the fixtures in memory where the screen shows the result (messages, who is in the room);
 * any other write just succeeds.
 */
export type FixtureRequest = { method: string; url: URL; body: Record<string, unknown> };
/** `method` defaults to GET; "ANY" answers every method. */
export type FixtureRoute = { method?: string; path: RegExp; handle: (m: RegExpMatchArray, req: FixtureRequest) => unknown };

const never = new Promise<never>(() => {});
const notFound = (what: string): never => {
  throw new ApiError(404, `${what} not found`);
};
const detailFixture = (id: string) => (FIXTURE_SCENARIO === "calm" && id === "case_lift" ? LIFT_APPROVED : DETAILS[id]);
const detailOf = (conversationId: string) => Object.values(DETAILS).find((x) => x.conversationId === conversationId);

const OWN: FixtureRoute[] = [
  {
    path: /^\/cases$/,
    handle: (_m, { url }) => {
      if (FIXTURE_SCENARIO === "loading") return never;
      const scenario = FIXTURE_SCENARIO === "calm" || FIXTURE_SCENARIO === "empty" ? FIXTURE_SCENARIO : "default";
      const conversationId = url.searchParams.get("conversationId");
      if (conversationId) {
        const d = detailOf(conversationId);
        return { items: d ? [{ ...d.card, group: "on_track" }] : [], chats: [], now: NOW, next: null };
      }
      return listOfBoard(fixtureBoard(BoardQuery.parse(Object.fromEntries(url.searchParams)), ME.id, scenario));
    },
  },
  {
    path: /^\/cases\/([^/]+)$/,
    handle: ([, id]) => {
      const d = detailFixture(id!);
      return d ? viewOfDetail(structuredClone(d), NOW) : notFound("Case");
    },
  },
  {
    path: /^\/cases\/([^/]+)\/work$/,
    handle: ([, id]) => {
      const d = detailFixture(id!);
      return d ? workOfDetail(structuredClone(d)) : notFound("Case");
    },
  },
  { path: /^\/conversations\/([^/]+)\/messages$/, handle: ([, id]) => [...(MESSAGES[id!] ?? [])] },
  {
    path: /^\/conversations\/([^/]+)$/,
    handle: ([, id]) =>
      MESSAGES[id!] ? { id, reservationId: `res_${id}`, channel: "app_chat", mode: "agent", assigneeId: null, assigneeName: null, members: [], createdAt: NOW } : notFound("Conversation"),
  },
  { path: /^\/conversations\/([^/]+)\/copilot$/, handle: ([, id], { url }) => copilotFor(id!, url.searchParams.get("source"), FIXTURE_SCENARIO !== "nomodel") },
  { path: /^\/conversations\/([^/]+)\/move-question$/, handle: ([, id], { url }) => moveQuestionFixture(id!, url.searchParams.get("unit") ?? "") },
  { path: /^\/cases\/[^/]+\/move-options$/, handle: () => RELOCATION },
  { path: /^\/cases$/, handle: (_m, { url }) => [detailOf(url.searchParams.get("conversationId") ?? "")].filter(Boolean).map((d) => ({ id: d!.card.caseId })) },
  { path: /^\/jobs\/([^/]+)$/, handle: ([, key]) => (TICKET_CASE[decodeURIComponent(key!)] ? { caseId: TICKET_CASE[decodeURIComponent(key!)] } : notFound("Ticket")) },
  {
    method: "POST",
    path: /^\/conversations\/([^/]+)\/messages$/,
    handle: ([, id], { body }) => {
      if (FIXTURE_SCENARIO === "offline") throw new ApiError(0, "Can't reach the server.");
      const message: Message = {
        id: `msg_local_${Date.now()}`,
        conversationId: id!,
        role: "staff",
        text: String(body.text ?? ""),
        audience: body.audience === "team" || body.audience === "private" ? body.audience : "everyone",
        internal: body.audience === "team" || body.audience === "private",
        ...(body.audience === "private" ? { privateTo: ME.id } : {}),
        author: { id: ME.id, name: ME.name },
        attachments: [],
        createdAt: new Date(Math.max(Date.parse(NOW), Date.now())).toISOString(),
      };
      (MESSAGES[id!] ??= []).push(message);
      return message;
    },
  },
  {
    method: "ANY",
    path: /^\/conversations\/([^/]+)\/members(?:\/([^/]+))?$/,
    handle: ([, id, memberId], { method, body }) => {
      const d = detailOf(id!);
      if (!d) return {};
      const who: RoomMember = method === "DELETE" ? { id: memberId!, name: "" } : body.id ? (body as RoomMember) : { id: ME.id, name: ME.name };
      d.members = method === "DELETE" ? d.members.filter((x) => x.id !== who.id) : [...d.members.filter((x) => x.id !== who.id), who];
      return {};
    },
  },
];

// Other streams' fixtures: any file in src/fixtures that exports `fixtureRoutes`.
const theirs = Object.values(import.meta.glob<{ fixtureRoutes?: FixtureRoute[] }>("../fixtures/*.ts", { eager: true })).flatMap((m) => m.fixtureRoutes ?? []);

/**
 * A design screen's sample data: `?fixture=design-<screen>` answers from
 * `src/fixtures/design/<screen>.ts` first (its `design.routes`), then from everything above. `clock` is
 * the moment the design shows; `persona` who looks.
 */
export type DesignFixture = { clock: string; persona?: string; routes: FixtureRoute[] };
const designs = import.meta.glob<{ design?: DesignFixture }>("../fixtures/design/*.ts", { eager: true });
const designName = FIXTURE_SCENARIO.startsWith("design-") ? FIXTURE_SCENARIO.slice("design-".length) : null;
const design: FixtureRoute[] = designName ? (designs[`../fixtures/design/${designName}.ts`]?.design?.routes ?? []) : [];

export async function fixtureRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const url = new URL(path, "http://fixtures");
  const method = init?.method ?? "GET";
  const req: FixtureRequest = { method, url, body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {} };
  await new Promise((r) => setTimeout(r, 120));
  for (const route of [...design, ...OWN, ...theirs]) {
    const m = url.pathname.match(route.path);
    if (m && (route.method === "ANY" || (route.method ?? "GET") === method)) return (await route.handle(m, req)) as T;
  }
  if (method === "GET") notFound(url.pathname);
  return {} as T;
}
