import { everySecretOf } from "../domain/access-codes.js";
import { EntityManager } from "@mikro-orm/postgresql";
import { MESSAGE_ORDER } from "../domain/message-order.js";
import { Injectable } from "@nestjs/common";
import type { AssistantAsker, AssistantCase, AssistantCases, OpenPromise, OpenPromises, WaitingCase } from "@stayfix/agents";
import type * as C from "@stayfix/contracts";
import { euroInText } from "../domain/money.js";
import { OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import { getPlaybook } from "@stayfix/playbook";
import { ConversationSchema, EventSchema, MessageSchema, ReservationSchema, UnitSchema } from "../entities/index.js";
import { answererOf, guestWaitingSince } from "./facts/guest.js";
import { CaseViewService } from "./case-view/service.js";
import { needFor, needsOf, waitsForOf, type NeedsYou, type WaitsFor } from "./case-view/needs.js";
import { type CaseFacts, type TicketFacts, type Viewer } from "./facts/types.js";

/** How many messages of a case the assistant reads: enough for "who said what last". */
const LAST_MESSAGES = 6;
/** How many cases find_case shows; it says how many more matched. */
const MAX_CASES = 3;
/** A check before the next arrival is "due" when its time is this close or past. */
const CHECK_DUE_MS = 12 * 3_600_000;

const open = (t: TicketFacts) => OPEN_TICKET_STATUSES.includes(t.status);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** Whose move it is, in words, from the board's own `waitsForOf`, never a second opinion. */
export function whoseMoveText(w: WaitsFor): string {
  switch (w.kind) {
    case "people":
      return `${w.people.map((p) => p.name).join(" and ")}${w.overdue ? " (no move for a while: the lead's too)" : ""}`;
    case "owner":
      return `the owner, ${w.name}${w.overdue ? " (no answer for a while)" : ""}`;
    case "team":
      return `${w.teamName}: nobody has taken it`;
    case "worker":
      return w.name;
    case "deciders":
      return w.guestSide ? "a lead or guest communication" : "a lead";
  }
}

/** What a need is about, in a few words. */
const NEED_WORDS: Record<NeedsYou["reason"], string> = {
  guest_waiting: "the guest waits for an answer",
  blocked: "a job is on hold",
  late: "a job is late",
  decision: "a suggestion waits for a yes or no",
  refund: "a refund waits for an OK",
  unassigned: "nobody has taken a job",
  not_fixed: "the guest says it is not fixed",
  check_before_repair: "the repair is expected after the check before the next guests",
};

/** The move message (relocation.service): its first line, and the access lines it carries. */
const MOVE_MESSAGE = /we've moved you to a free apartment/i;
/** A code or a password after its word ("Code: **1234**", "Wi-Fi: Home / s3cret", "PIN 4711", "password is x"). */
// The secret itself has a digit (a code, "stay-720490"); a network name may come first ("Home / s3cret").
const ACCESS_WORDS = /\b(door ?code|code|pin|passcode|password|passwort|kennwort|wi-?fi|wlan)\b(\s*(?:is|:|=|-)?\s*)(\*{0,2})(?:[^\s*,.;/]+\s*\/\s*)?(?=[^\s*,.;]*\d)[^\s*,.;]+\3/gi;

/**
 * A message as the assistant may read it: access details never reach it. The move message is
 * said in a few words; any code or password after its word is hidden; and every code and Wi-Fi password
 * on file is hidden wherever it appears.
 */
export function withoutAccess(text: string, secrets: string[]): string {
  if (MOVE_MESSAGE.test(text)) return "[Sent the new apartment's address and access details.]";
  let out = text.replace(ACCESS_WORDS, (_m, word: string, sep: string) => `${word}${sep || ": "}[hidden]`);
  for (const s of secrets) out = out.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\p{L}\\p{N}])`, "gu"), "$1[hidden]");
  return out;
}

/** One answer's reading of the board: computed once per run and shared by every tool of it. */
interface Snapshot {
  now: Date;
  viewer: Viewer;
  board: C.BoardView;
  facts: CaseFacts[];
  /** Times told to guests that were withdrawn: ticket id → when the time was set. */
  withdrawn: Map<string, Date>;
}

/**
 * What the ops assistant reads about guests' cases, from the same lists the caller's board
 * shows (the board's own query and the board's own viewer), derived the board's way: who answers, what
 * colleagues last said, what was offered, each job's state, whose move it is, and what the record shows
 * we told guests that is still open. Queries only.
 */
@Injectable()
export class AssistantFactsService {
  /** One reading per run: the asker object is the run's (bound by the api in the run's request context). */
  private readonly runs = new WeakMap<AssistantAsker, Promise<Snapshot>>();

  constructor(
    private readonly em: EntityManager,
    private readonly board: CaseViewService,
  ) {}

  /** The caller's board: its rows, the facts of its cases and the board's own viewer, once per run. */
  snapshot(asker: AssistantAsker, now = new Date()): Promise<Snapshot> {
    let run = this.runs.get(asker);
    if (!run) {
      run = this.read(asker, now);
      this.runs.set(asker, run);
      // A failed reading is not kept: the next tool call reads again.
      run.catch(() => this.runs.delete(asker));
    }
    return run;
  }

  private async read(asker: AssistantAsker, now: Date): Promise<Snapshot> {
    // The managers the asker may hear about (derived on the server): one is the board's own
    // manager filter; several (a partner of two) read every board row and keep theirs.
    const only = asker.managers;
    const one = only?.length === 1 ? only[0] : undefined;
    const query = { ...(asker.team ? { team: asker.team } : {}), ...(one ? { manager: one } : {}) };
    const who: Viewer = { staffId: asker.staffId ?? null, name: asker.name ?? null, ...(asker.team ? { team: asker.team } : {}) };
    const em = this.em.fork();
    const viewer = await this.board.viewerOf(em, who, query);
    const read = await this.board.board({ scope: "all", ...query }, who, now);
    const ours = (c: C.CaseCard) => !only || only.includes(c.managerId);
    const board: C.BoardView = { ...read, needsYou: read.needsYou.filter(ours), waitingForOthers: (read.waitingForOthers ?? []).filter(ours), onTrack: read.onTrack.filter(ours), closedToday: read.closedToday.filter(ours) };
    // Chat cards (a guest without a case) carry the conversation's id: they have no case facts.
    const ids = [...board.needsYou, ...(board.waitingForOthers ?? []), ...board.onTrack, ...board.closedToday].filter((c) => !c.conversationId).map((c) => c.caseId);
    // The board's own manager filter, once more: a partner's person never reads another manager's case.
    const facts = (await this.board.factsOf([...new Set(ids)], now)).filter((f) => !only || only.includes(f.managerId));
    const candidates = facts.flatMap((f) => f.tickets.filter((t) => t.guestFacing && open(t) && !t.eta));
    const sets = candidates.length ? await em.find(EventSchema, { ticketId: { $in: candidates.map((t) => t.id) }, type: "ticket.eta_set" }, { orderBy: { at: "desc" } }) : [];
    const withdrawn = new Map<string, Date>();
    for (const t of candidates) {
      // A time set since the job was last opened, and none now: the time the guest was told no longer holds.
      const last = sets.find((e) => e.ticketId === t.id && e.at >= t.openedAt);
      if (last) withdrawn.set(t.id, last.at);
    }
    return { now, viewer, board, facts, withdrawn };
  }

  /** Cases matching a guest's name, an apartment code, a ticket key or a problem (whole words), most recent first. */
  async cases(search: string, asker: AssistantAsker): Promise<AssistantCases> {
    const { facts, viewer, now } = await this.snapshot(asker);
    const q = search.trim().toLowerCase();
    if (q.length < 2) return { cases: [], moreNotShown: 0 };
    // Whole words of the search (3 letters or more): a guest "Al" is never found in "Hall".
    const said = new Set(q.split(/[^\p{L}\p{N}-]+/u).filter((w) => w.length >= 3));
    // The search names the case (a word of its guest, apartment, problem or a ticket key is a word of the
    // search), or the case's name has the whole search in it.
    const hit = (f: CaseFacts) =>
      [f.guest?.name, f.unitCode, f.title, f.summary, f.place, ...f.tickets.map((t) => t.key)].some((v) => {
        if (!v) return false;
        const value = v.toLowerCase();
        return value.includes(q) || value.split(/[^\p{L}\p{N}-]+/u).some((w) => w.length >= 3 && said.has(w));
      });
    const all = facts.filter(hit).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    const found = all.slice(0, MAX_CASES);
    const em = this.em.fork();
    const messages = found.length
      ? await em.find(MessageSchema, { conversation: { $in: found.map((f) => f.conversation.id) }, audience: "everyone", role: { $in: ["guest", "staff", "agent"] } }, { orderBy: MESSAGE_ORDER })
      : [];
    const secrets = found.length ? await this.secrets(em, found) : [];
    return {
      moreNotShown: all.length - found.length,
      cases: found.map((f): AssistantCase => {
        const mine = messages.filter((m) => m.conversation.id === f.conversation.id).slice(-LAST_MESSAGES);
        const need = needFor(f, viewer, now)?.need ?? null;
        return {
          caseId: f.id,
          origin: f.origin,
          title: f.title,
          status: f.status,
          apartment: f.unitCode,
          city: f.city,
          guest: f.guest?.name ?? null,
          guestNowIn: f.guestNowIn,
          answering: answererOf(f)?.name ?? null,
          askedToAnswer: (f.pulledIn ?? []).map((p) => ({ name: p.name, at: p.at.toISOString() })),
          guestWaitingSince: iso(guestWaitingSince(f, now)),
          lastMessages: mine.map((m) => {
            const text = withoutAccess(m.text, secrets);
            return {
              by: m.role === "guest" ? "guest" : m.role === "agent" ? "Fixie" : (m.author?.name ?? "a colleague"),
              role: m.role === "guest" ? ("guest" as const) : m.role === "agent" ? ("fixie" as const) : ("colleague" as const),
              at: m.createdAt.toISOString(),
              text: text.length > 300 ? `${text.slice(0, 297)}…` : text,
            };
          }),
          offered: offeredOf(f),
          jobs: f.tickets.map((t) => ({
            key: t.key,
            title: t.title,
            status: t.status === "blocked" ? "on hold" : t.status,
            team: t.teamName,
            assignee: t.assignee,
            eta: iso(t.eta),
            dueAt: iso(t.dueAt),
            late: open(t) && !!t.dueAt && t.dueAt < now,
            onHoldBecause: t.status === "blocked" ? (t.ownerApproval?.status === "pending" ? `waiting for the owner to approve €${t.ownerApproval.amountEur}` : t.blockReason ? withoutAccess(t.blockReason, secrets) : null) : null,
          })),
          suggested: f.suggestions.filter((x) => x.status === "pending").map(suggestionWords),
          waitingFor: need ? { what: NEED_WORDS[need.reason], since: need.since.toISOString(), whoseMove: whoseMoveText(waitsForOf(f, need, now)) } : null,
        };
      }),
    };
  }

  /**
   * The door codes and Wi-Fi passwords, current and past, of the apartments these cases are about
   * and of their guests' stays (a moved guest's new one too): hidden wherever a message repeats one,
   * as whole words of 4+ characters (shorter ones would hide ordinary words).
   */
  private async secrets(em: EntityManager, cases: CaseFacts[]): Promise<string[]> {
    const conversations = await em.find(ConversationSchema, { id: { $in: cases.map((f) => f.conversation.id) } }, { fields: ["reservation"] });
    const stays = await em.find(ReservationSchema, { id: { $in: conversations.flatMap((c) => (c.reservation ? [c.reservation.id] : [])) } }, { fields: ["unit"] });
    const unitIds = [...new Set([...cases.map((f) => f.unitId), ...stays.map((r) => r.unit.id)])];
    return [...new Set((await everySecretOf(em, unitIds)).filter((x) => x.length >= 4))].sort((a, b) => b.length - a.length);
  }

  /**
   * The references an answer carries: what its tools named, resolved by id, kept only when
   * the answer's text says it and the caller's board can show it (a partner's person never gets a
   * link to another manager's case or apartment). A ticket opens its case on the Fix tab; a case
   * opens as the board opens it; an apartment opens its page. A label two cases share is no link.
   */
  async references(text: string, named: RefCandidates, asker: AssistantAsker): Promise<AssistantRef[]> {
    const says = (label: string) => text.includes(label);
    const wanted = { tickets: [...named.tickets].filter(says), apartments: [...named.apartments].filter(says), cases: [...named.cases].filter(([, ls]) => [...ls].some(says)) };
    if (!wanted.tickets.length && !wanted.apartments.length && !wanted.cases.length) return [];
    const { facts } = await this.snapshot(asker);
    const shown = new Map(facts.map((f) => [f.id, f]));
    const em = this.em.fork();
    const refs: AssistantRef[] = [];
    for (const key of wanted.tickets) {
      const f = facts.find((x) => x.tickets.some((t) => t.key === key));
      if (f) refs.push({ kind: "ticket", label: key, caseId: f.id, tab: "fix" });
    }
    if (wanted.apartments.length) {
      const units = await em.find(UnitSchema, { idReference: { $in: wanted.apartments } }, { fields: ["idReference", "manager"] });
      for (const u of units) if (!asker.managers || asker.managers.includes(u.manager.id)) refs.push({ kind: "apartment", label: u.idReference, code: u.idReference });
    }
    const byLabel = new Map<string, string[]>();
    for (const [caseId, labels] of wanted.cases) {
      if (!shown.has(caseId)) continue;
      for (const l of labels) if (says(l)) byLabel.set(l, [...(byLabel.get(l) ?? []), caseId]);
    }
    for (const [label, ids] of byLabel) if (ids.length === 1) refs.push({ kind: "case", label, caseId: ids[0]! });
    return refs;
  }


  /** The asker's board as the board lists it and in its order: what needs them, what waits for others, the rest. */
  async waiting(asker: AssistantAsker): Promise<WaitingCase[]> {
    const { board, facts } = await this.snapshot(asker);
    const byId = new Map(facts.map((f) => [f.id, f]));
    const row = (c: C.CaseCard, forYou: WaitingCase["forYou"]): WaitingCase => {
      const f = byId.get(c.caseId);
      return {
        caseId: c.caseId,
        title: c.title,
        guest: c.guestName,
        apartment: c.place,
        forYou,
        headline: c.needsYou?.headline ?? c.word ?? c.stage,
        line: c.line,
        since: c.needsYou?.since ?? c.waitingFor?.since ?? c.updatedAt,
        whoseMove: forYou === "you" ? "you" : (c.waitingFor?.text ?? c.waitingFor?.name ?? "nobody's move yet"),
        jobs: f ? f.tickets.filter(open).map((t) => ({ key: t.key, title: t.title, status: t.status === "blocked" ? "on hold" : t.status })) : [],
        nextArrival: f?.arrivals[0]?.checkIn.toISOString() ?? null,
      };
    };
    return [...board.needsYou.map((c) => row(c, "you")), ...(board.waitingForOthers ?? []).map((c) => row(c, "other")), ...board.onTrack.map((c) => row(c, "none"))];
  }

  /** What the record shows we told guests that is still open, oldest first; and what it cannot show. */
  async openPromises(asker: AssistantAsker): Promise<OpenPromises> {
    const { facts, viewer, now, withdrawn } = await this.snapshot(asker);
    return {
      promises: facts.flatMap((f) => promisesOf(f, viewer, now, withdrawn)).sort((a, b) => a.since.localeCompare(b.since)),
      note: "These are what the record shows. A promise made only in words (a colleague writing \"we are sending someone\") is not here: a case's last messages (find_case) show those.",
    };
  }
}

/** A pending suggestion in a few words: it is only a suggestion until a person says yes. */
function suggestionWords(x: { change: { kind: string; title?: string; ticketKey?: string; to?: string; unitCode?: string } }): string {
  const c = x.change;
  if (c.kind === "create") return `a new job: ${c.title}`;
  if (c.kind === "relocate") return `move the guest to ${c.unitCode}`;
  if (c.kind === "status") return c.to === "todo" ? `reopen ${c.ticketKey} (To do again)` : `${c.ticketKey} to ${c.to === "blocked" ? "on hold" : c.to === "in_progress" ? "in progress" : c.to === "acknowledged" ? "accepted" : c.to}`;
  return `${c.ticketKey ?? "a job"} to the whole ${c.to}`;
}

/** A refund's state, as its status says it (no more). */
const refundSaid = (d: C.Decision) =>
  d.status === "open"
    ? `A refund of ${euroInText(d.amountCents)} waits for ${d.decider === "lead" ? "a lead's" : "a colleague's"} OK.`
    : d.status === "withdrawn"
      ? `A refund of ${euroInText(d.amountCents)} was taken back.`
      : `A refund of ${euroInText(d.amountCents)} was ${d.outcome === "approved" ? "approved" : "declined"}.`;

/** What the record shows was offered or done for the guest (refunds, a move), never from a message's words. */
function offeredOf(f: CaseFacts): string[] {
  const out: string[] = [];
  if (f.movedTo) out.push(`The guest was moved to ${f.movedTo.unitCode}.`);
  for (const d of f.refunds) out.push(refundSaid(d));
  return out;
}

/**
 * One case's open promises, each from the record, with whose move it is from the board's own
 * needs (`needsOf` → `waitsForOf`): the hand-over need says that Fixie told the guest a colleague will
 * answer (and its kind: `money` is a money question passed on).
 */
export function promisesOf(f: CaseFacts, viewer: Viewer, now: Date, withdrawn: Map<string, Date> = new Map()): OpenPromise[] {
  const needs = needsOf(f, viewer, now);
  const moveFor = (pick: (n: NeedsYou) => boolean, fallback: string) => {
    const n = needs.find(pick);
    return n ? whoseMoveText(waitsForOf(f, n, now)) : fallback;
  };
  const base = { caseId: f.id, caseTitle: f.title, guest: f.guest?.name ?? null, apartment: f.unitCode, city: f.city };
  const out: OpenPromise[] = [];
  const guest = f.guest?.name ?? "the guest";
  for (const t of f.tickets.filter(open)) {
    // A time told to the guest: only a guest-facing job's time reaches them.
    if (t.guestFacing && t.eta && t.status !== "blocked") {
      const passed = t.eta < now;
      out.push({ ...base, kind: "time_told", ticketKey: t.key, since: (t.etaSetAt ?? t.eta).toISOString(), what: `${guest} was given a time for "${t.title}"${passed ? "; that time has passed" : ""}.`, whoseMove: t.assignee ?? moveFor((n) => n.ticket === t, t.teamName) });
    }
    // A time told that no longer holds: a new time is still owed.
    const was = withdrawn.get(t.id);
    if (t.guestFacing && !t.eta && was && t.status !== "blocked") {
      out.push({ ...base, kind: "time_withdrawn", ticketKey: t.key, since: was.toISOString(), what: `${guest} was told the time for "${t.title}" no longer holds; a new time is owed.`, whoseMove: t.assignee ?? moveFor((n) => n.ticket === t, `${t.teamName}: nobody has taken it`) });
    }
    // On hold: the guest's status line says we will write when it moves.
    if (t.guestFacing && t.status === "blocked") {
      out.push({ ...base, kind: "on_hold_will_write", ticketKey: t.key, since: (t.blockedAt ?? t.createdAt).toISOString(), what: `"${t.title}" is on hold; ${guest} was told we will write when it moves.`, whoseMove: moveFor((n) => n.reason === "blocked" && n.ticket === t, t.teamName) });
    }
    // A check before the next arrival that is due: it is for the next guests, not the one staying now.
    const template = getPlaybook(f.playbookId)?.tickets.find((x) => x.id === t.playbookStep);
    if (template?.dueBeforeNextArrivalMinutes !== undefined && t.dueAt && t.dueAt.getTime() <= now.getTime() + CHECK_DUE_MS) {
      out.push({ ...base, guest: null, kind: "check_due", ticketKey: t.key, since: t.dueAt.toISOString(), what: `"${t.title}" is due before the next guests arrive${t.dueAt < now ? "; it is late" : ""}.`, whoseMove: t.assignee ?? moveFor((n) => n.ticket === t, `${t.teamName}: nobody has taken it`) });
    }
  }
  // Fixie handed the guest over (the board's hand-over need): it told them a colleague will answer.
  const handover = needs.find((n) => n.reason === "guest_waiting" && n.handoverKind);
  if (handover) {
    const who = whoseMoveText(waitsForOf(f, handover, now));
    out.push(
      handover.handoverKind === "money"
        ? { ...base, kind: "money_question", ticketKey: handover.ticket?.key ?? null, since: handover.since.toISOString(), what: `${guest} asked about money; Fixie told them a colleague will answer, and nobody has yet.`, whoseMove: who }
        : { ...base, kind: "asked_to_answer", ticketKey: handover.ticket?.key ?? null, since: handover.since.toISOString(), what: `Fixie told ${guest} that a colleague will answer, and nobody has yet.`, whoseMove: who },
    );
  } else {
    // A colleague someone pulled in after the guest began to wait, and the guest still waits.
    const waiting = guestWaitingSince(f, now);
    const asked = waiting ? (f.pulledIn ?? []).filter((p) => p.at >= waiting) : [];
    if (waiting && asked.length) {
      out.push({ ...base, kind: "asked_to_answer", ticketKey: null, since: asked[0]!.at.toISOString(), what: `${asked.map((p) => p.name).join(" and ")} ${asked.length > 1 ? "were" : "was"} asked to answer ${guest}, who still waits.`, whoseMove: moveFor((n) => n.reason === "guest_waiting", asked.map((p) => p.name).join(" and ")) });
    }
  }
  // A refund that waits: what its status says, no more.
  for (const d of f.refunds.filter((x) => x.status === "open")) {
    out.push({ ...base, kind: "refund_waiting", ticketKey: null, since: d.askedAt, what: `${refundSaid(d)} (${guest})`, whoseMove: moveFor((n) => n.reason === "refund" && n.refund?.id === d.id, d.decider === "lead" ? "a lead" : "guest communication") });
  }
  return out;
}

/** What an answer names that the console can open: carried next to the text, linked by its exact label. */
export type AssistantRef =
  | { kind: "ticket"; label: string; caseId: string; tab: "fix" }
  | { kind: "apartment"; label: string; code: string }
  | { kind: "case"; label: string; caseId: string };

/** What a tool result names: ticket keys, apartment codes, cases with their title and guest. */
export interface RefCandidates {
  tickets: Set<string>;
  apartments: Set<string>;
  cases: Map<string, Set<string>>;
}

const TICKET_KEY = /^SF-\d+$/;
const UNIT_CODE = /^[A-Z]{3}-[A-Z]{3}-\d{3}$/;

/** Walk a tool's result for the things it names (structure, not guessing in the text). */
export function collectRefs(value: unknown, into: RefCandidates = { tickets: new Set(), apartments: new Set(), cases: new Map() }): RefCandidates {
  if (Array.isArray(value)) {
    for (const v of value) collectRefs(v, into);
    return into;
  }
  if (!value || typeof value !== "object") return into;
  const o = value as Record<string, unknown>;
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === "string") {
      if ((k === "key" || k === "ticketKey") && TICKET_KEY.test(v)) into.tickets.add(v);
      if ((k === "code" || k === "unitCode" || k === "apartment") && UNIT_CODE.test(v)) into.apartments.add(v);
      if (k === "unitCodes") continue;
    } else if (Array.isArray(v) && k === "unitCodes") {
      for (const c of v) if (typeof c === "string" && UNIT_CODE.test(c)) into.apartments.add(c);
    } else collectRefs(v, into);
  }
  // A case as the assistant's case tools give it (with its guest), not a paper or a ticket that only points at one.
  if (typeof o.caseId === "string" && "guest" in o) {
    const labels = into.cases.get(o.caseId) ?? new Set<string>();
    for (const l of [o.title, o.caseTitle, o.guest]) if (typeof l === "string" && l.trim().length > 3) labels.add(l.trim());
    into.cases.set(o.caseId, labels);
  }
  return into;
}
