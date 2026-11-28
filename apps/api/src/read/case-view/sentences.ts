/**
 * Every sentence the console shows about a case, built from facts by templates. No model
 * writes these: the same facts always read the same. Times are local to the apartment's city and
 * relative to `now` ("at 23:09", "tomorrow at 15:00", "36 minutes ago").
 *
 * The facts come from CaseViewService; what is derived from them (stage, why a case needs you)
 * is passed in, so this file only words things.
 */
import { DOCUMENT_REQUEST } from "../../domain/cases.service.js";
import { languageNameOf } from "@stayfix/agents";
import { doneInChat } from "../../domain/routing.js";
import { clockTime } from "../../domain/time.js";
import { guestStaysNow } from "../../domain/stays.js";
import { endSentence } from "../../domain/text.js";
import type * as C from "@stayfix/contracts";
import { PERSON_CALL_WORDS } from "@stayfix/playbook";
import type { CaseFacts, TicketFacts } from "../facts/types.js";
import type { NeedsYou } from "./needs.js";

// ---------------------------------------------------------------------------------------------
// Time

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** "23:09", "09:00", "00:16": the apartment's local time, two-digit hours (as the guest app says it). */
export const clock = (d: Date, tz: string): string => clockTime(d, tz);

const localDay = (d: Date, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d); // YYYY-MM-DD

/** Calendar days from `now` to `d` in the apartment's zone: 0 today, 1 tomorrow, -1 yesterday. */
export function dayOffset(d: Date, now: Date, tz: string): number {
  return Math.round((Date.parse(localDay(d, tz)) - Date.parse(localDay(now, tz))) / DAY);
}

export const weekday = (d: Date, tz: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: tz }).format(d);
const dayMonth = (d: Date, tz: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: tz }).format(d);

/** "at 23:09", "tomorrow at 12:00", "yesterday at 18:40", "on Saturday at 10:00", "on 3 December at 10:00". */
export function when(d: Date, now: Date, tz: string): string {
  const n = dayOffset(d, now, tz);
  const t = clock(d, tz);
  if (n === 0) return `at ${t}`;
  if (n === 1) return `tomorrow at ${t}`;
  if (n === -1) return `yesterday at ${t}`;
  if (n > 1 && n < 7) return `on ${weekday(d, tz)} at ${t}`;
  return `on ${dayMonth(d, tz)} at ${t}`;
}

/** The short form beside a step: "23:09", "tomorrow 9:00", "Saturday 10:00". */
export function whenShort(d: Date, now: Date, tz: string): string {
  const n = dayOffset(d, now, tz);
  const t = clock(d, tz);
  if (n === 0) return t;
  if (n === 1) return `tomorrow ${t}`;
  if (n === -1) return `yesterday ${t}`;
  if (n > 1 && n < 7) return `${weekday(d, tz)} ${t}`;
  return `${dayMonth(d, tz)} ${t}`;
}

/**
 * A time a person is expected (an ETA, a due time) said from `now`: coming → "arrives at
 * 23:26", "arrives tomorrow at 00:16"; passed → "was expected at 23:26", "was expected yesterday at
 * 23:26". Never "arrives yesterday".
 */
export function arrivesWhen(who: string, eta: Date, now: Date, tz: string): string {
  return eta > now ? `${who} arrives ${when(eta, now, tz)}` : `${who} was expected ${when(eta, now, tz)}`;
}

/** "Tom expects to be done by 23:26" / passed: "Tom expected to be done by 23:26" ("yesterday 23:26"). */
export function doneByWhen(who: string, eta: Date, now: Date, tz: string, you = false): string {
  const verb = eta > now ? (you ? "expect" : "expects") : "expected";
  return `${who} ${verb} to be done by ${whenShort(eta, now, tz)}`;
}

/** " Due at 22:44." / passed: " It was due at 22:44." */
export function dueWhen(due: Date, now: Date, tz: string): string {
  return due > now ? ` Due ${when(due, now, tz)}.` : ` It was due ${when(due, now, tz)}.`;
}

/** "Saturday", "tomorrow", "today": a day only. */
export function dayWord(d: Date, now: Date, tz: string): string {
  const n = dayOffset(d, now, tz);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n > 1 && n < 7) return weekday(d, tz);
  return dayMonth(d, tz);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "35 minutes", "1 hour 10 minutes", "2 days". */
export function duration(ms: number): string {
  const m = Math.max(1, Math.round(ms / MIN));
  if (m < 60) return plural(m, "minute");
  if (m < 24 * 60) {
    const h = Math.floor(m / 60);
    const rest = m % 60;
    return rest ? `${plural(h, "hour")} ${plural(rest, "minute")}` : plural(h, "hour");
  }
  return plural(Math.round(m / (24 * 60)), "day");
}

/** "just now", "36 minutes ago", "3 hours ago", "2 days ago". */
export function ago(d: Date, now: Date): string {
  const ms = now.getTime() - d.getTime();
  if (ms < MIN) return "just now";
  if (ms < HOUR) return `${plural(Math.floor(ms / MIN), "minute")} ago`;
  if (ms < DAY) return `${plural(Math.floor(ms / HOUR), "hour")} ago`;
  return `${plural(Math.floor(ms / DAY), "day")} ago`;
}

/** A wait said as its length: "20 min", "5 h" (hours rounded down), from a day "2 days". */
export function waitLength(ms: number): string {
  const m = Math.max(1, Math.floor(ms / MIN));
  if (m < 60) return `${m} min`;
  if (m < 24 * 60) return `${Math.floor(m / 60)} h`;
  return plural(Math.floor(m / (24 * 60)), "day");
}

/**
 * The row's time word (the word table): how long, always a length, because the board shows no
 * clock: "waiting 12 min", "waiting 5 h", "waiting 2 days", "on hold 2 h", "late 40 min".
 */
export function sinceWord(reason: C.NeedsYouReason, since: Date, now: Date, _tz?: string): string {
  const base = reason === "blocked" ? "on hold" : reason === "late" ? "late" : "waiting";
  const ms = now.getTime() - since.getTime();
  // Under a minute: "just now".
  return ms < MIN ? "just now" : `${base} ${waitLength(ms)}`;
}

/** A case's ending under "Waiting for someone else": "Lena, for 12 min", "Helga Weber, for 2 h", "Local team Berlin, nobody yet". */
export function waitingForText(name: string, nobody: boolean, since: Date, now: Date, _tz?: string): string {
  const ms = now.getTime() - since.getTime();
  return nobody ? `${name}, nobody yet` : ms < MIN ? `${name}, just now` : `${name}, for ${waitLength(ms)}`;
}

/** Someone has not answered for too long: "Lena has not answered for 20 min.", "Lena and Tom have not answered…". */
export function notAnsweredLine(name: string, since: Date, now: Date): string {
  return `${name} ${name.includes(" and ") ? "have" : "has"} not answered for ${waitLength(now.getTime() - since.getTime())}.`;
}

/** "6 minutes over", "2 hours over". */
export function over(due: Date, now: Date): string {
  const ms = Math.max(MIN, now.getTime() - due.getTime());
  return ms < HOUR ? `${plural(Math.floor(ms / MIN), "minute")} over` : `${plural(Math.floor(ms / HOUR), "hour")} over`;
}

// ---------------------------------------------------------------------------------------------
// Pieces

export { firstName } from "../../domain/names.js";
import { firstName } from "../../domain/names.js";
const eur = (n: number) => `€${n.toLocaleString("en-GB")}`;

/**
 * What Fixie asked, as the end of "After Fixie asked at 15:22 …": "Is the water hot now?" →
 * "whether the water is hot", "Are you inside now?" → "whether Mei is inside"; any other question is
 * quoted as it was asked.
 */
export function askedWhat(question: string, guest: string): string {
  const last = question.trim().split(/(?<=[.!?])\s+/).at(-1) ?? question;
  const m = /^(Is|Are) (you|it|everything|the [\p{L}-]+) (.+?)(?: now)?\?$/u.exec(last);
  if (!m) return `“${last}”`;
  const who = m[2] === "you" ? guest : m[2];
  return `whether ${who} is ${m[3]}`;
}

/** A guest's words, short enough for one sentence. */
export function quote(text: string, max = 90): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return `“${flat}”`;
  const cut = flat.slice(0, max);
  return `“${cut.slice(0, cut.lastIndexOf(" ") > 40 ? cut.lastIndexOf(" ") : max).replace(/[,.;:!?]$/, "")}…”`;
}

/**
 * The guest's words from the sentence that mentions money: "I want a refund." is what the row
 * must show, not the 40 minutes before it. Without such a sentence, the words as they are.
 */
export function fromMoneySentence(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const sentences = flat.match(/[^.!?]+[.!?]*\s*/g) ?? [flat];
  const i = sentences.findIndex((s) => PERSON_CALL_WORDS.money.test(s));
  return i > 0 ? sentences.slice(i).join("").trim() : flat;
}

export const STAGE_LABEL: Record<C.CaseStage, string> = {
  reported: "Reported",
  assigned: "Assigned",
  in_progress: "In progress",
  fixed: "Fixed",
  confirmed: "Confirmed",
};

/** Who does the work, by first name; the team when nobody has it. */
export function workerOf(t: TicketFacts): string {
  const who = t.assignee ?? t.acceptedBy?.name ?? null;
  return who ? firstName(who) : t.teamName;
}

/** What the guest knows, said after a line about the work. Empty for a team case. */
function guestClause(f: CaseFacts): string {
  if (!f.guest) return "";
  return f.conversation.mode === "agent" ? ` Fixie is talking to ${f.guest.name}.` : ` ${f.guest.name} knows.`;
}

/** Who talks with the guest right now: Fixie, or the colleague who took over. */
function talkingTo(f: CaseFacts, guest: string): string {
  if (f.conversation.mode === "agent") return `Fixie is talking to ${guest}.`;
  return `${f.conversation.assigneeName ? firstName(f.conversation.assigneeName) : "A colleague"} is talking to ${guest}.`;
}

/**
 * The owner's no is the reason for a block only while it is the latest thing that happened to it:
 * the decision came after the ticket was blocked (it was blocked to ask the owner). A later block
 * ("Part arrives Friday") has its own reason.
 */
export function declinedNow(t: TicketFacts | undefined): boolean {
  const a = t?.ownerApproval;
  if (!a || a.status !== "declined" || !a.decidedAt) return false;
  return !t!.blockedAt || Date.parse(a.decidedAt) >= t!.blockedAt.getTime();
}

/** The owner said no, in their words. */
function ownerDeclined(t: TicketFacts): string {
  const a = t.ownerApproval!;
  return `The owner declined ${eur(a.amountEur)}${a.note ? `: ${quote(a.note, 120)}` : "."}`;
}

/**
 * Who the problem touches: the people in the apartment now first (a guest's case), then the next
 * arrival. "Mei Rossi and 5 others are staying there tonight. The next guests arrive tomorrow at 16:00."
 */
function whoIsAffected(f: CaseFacts, now: Date): string {
  // Only a stay that is in house now: a guest who has not arrived yet is not "staying there".
  const inHouse = !!f.guest && guestStaysNow(f.guest, now);
  if (!f.guest || f.closedAt || !inHouse) return arrivalsSentence(f, now);
  const others = Math.max(0, (f.guest.guests ?? 1) - 1);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: f.timeZone }).format(now));
  const part = hour >= 17 || hour < 5 ? "tonight" : "today";
  const who = others ? `${f.guest.name} and ${others} ${others === 1 ? "other" : "others"} are` : `${f.guest.name} is`;
  return ` ${who} staying there ${part}.${arrivalsSentence(f, now)}`;
}

/** The viewer's own open work, on the board's row: "You have it. Due at 22:44." */
export function yoursLine(f: CaseFacts, t: TicketFacts, now: Date): string {
  // Work done in the chat is not a visit: "done by", never "be there".
  // A time that has passed is said as passed.
  const eta = (iso: Date) =>
    doneInChat(t)
      ? ` ${doneByWhen("You", iso, now, f.timeZone, true)}.`
      : iso > now
        ? ` You expect to be there ${when(iso, now, f.timeZone)}.`
        : ` You expected to be there ${when(iso, now, f.timeZone)}.`;
  return `You have it.${t.eta ? eta(t.eta) : t.dueAt ? dueWhen(t.dueAt, now, f.timeZone) : ""}`;
}

/** The same on the current step; without the time when the step's note already says it (said once). */
export function yoursDetail(f: CaseFacts, t: TicketFacts, now: Date, timeInNote = false): string {
  return timeInNote ? `${t.teamName}. You have it.` : `${t.teamName}. ${yoursLine(f, t, now)}`;
}

/** "Blocked since 19:40", "since yesterday at 19:40". */
const since = (d: Date, now: Date, tz: string) => (dayOffset(d, now, tz) === 0 ? clock(d, tz) : when(d, now, tz));

/** The next arrivals of the day that comes first, and how many people they bring. */
function nextArrivals(f: CaseFacts, now: Date): { day: string; at: Date; bookings: number; people: number } | null {
  const first = f.arrivals[0];
  if (!first) return null;
  const day = dayWord(first.checkIn, now, f.timeZone);
  const same = f.arrivals.filter((a) => dayWord(a.checkIn, now, f.timeZone) === day);
  return { day, at: first.checkIn, bookings: same.length, people: same.reduce((n, a) => n + a.guests, 0) };
}

/** "5 guests arrive there tomorrow." / "The next guest arrives on Saturday at 15:00." / "". */
function arrivalsSentence(f: CaseFacts, now: Date): string {
  const next = nextArrivals(f, now);
  if (!next) return "";
  const soon = dayOffset(next.at, now, f.timeZone) <= 1;
  if (soon && next.bookings > 1) return ` ${next.people} guests arrive there ${next.day}.`;
  return ` The next ${next.people === 1 ? "guest arrives" : "guests arrive"} ${when(next.at, now, f.timeZone)}.`;
}

/** "is empty until Saturday", "has Mei Rossi staying until Friday", "is empty". */
function occupancy(f: CaseFacts, now: Date): string {
  if (f.staying) return `has ${f.staying.name} staying until ${dayWord(f.staying.checkOut, now, f.timeZone)}`;
  if (f.arrivals[0]) return `is empty until ${dayWord(f.arrivals[0].checkIn, now, f.timeZone)}`;
  return "is empty";
}

/** Who is at the place: an apartment is occupied or empty; for a building, only who arrives. */
function placeNow(f: CaseFacts, now: Date): string {
  if (f.wholeBuilding) return arrivalsSentence(f, now).trim() || "Nobody arrives there in the next days.";
  return `${f.place} ${occupancy(f, now)}.`;
}

const dueSentence = (t: TicketFacts, f: CaseFacts, now: Date) => (t.dueAt ? dueWhen(t.dueAt, now, f.timeZone) : "");

/** The owner was asked and has not answered. */
const pendingApproval = (t: TicketFacts | undefined) => (t?.ownerApproval?.status === "pending" ? t.ownerApproval : null);

/**
 * What a suggestion would do, as the end of "Fixie suggests …". The job by its title, never its key
 * (readers do not know keys): "marking “Second quote” done".
 */
export function suggestionPhrase(s: C.TicketSuggestion, tickets: Pick<TicketFacts, "key" | "title">[] = [], guest: string | null = null): string {
  const c = s.change;
  const job = (key: string) => {
    const t = tickets.find((x) => x.key === key);
    return t ? `“${t.title}”` : "the job";
  };
  switch (c.kind) {
    case "priority":
      return `raising ${job(c.ticketKey)} to ${c.to.toUpperCase()}`;
    case "status":
      // A job "is reopened" / "is To do again", "on hold", never "moved to todo".
      if (c.to === "todo") return `reopening ${job(c.ticketKey)}`;
      if (c.to === "blocked") return `putting ${job(c.ticketKey)} on hold`;
      if (c.to === "acknowledged") return `marking ${job(c.ticketKey)} accepted`;
      return c.to === "done" || c.to === "cancelled" ? `marking ${job(c.ticketKey)} ${c.to}` : `marking ${job(c.ticketKey)} in progress`;
    case "widen":
      return `widening ${job(c.ticketKey)} to the ${c.to === "unit" ? "apartment" : "building"}`;
    case "relocate":
      return `moving ${guest ?? "the guest"} to ${c.unitCode}`;
    case "create":
      return `a new job: ${c.title}`;
  }
}

// ---------------------------------------------------------------------------------------------
// The card

/** How a closed case ended, and the work that is still open, if any. */
function closedLine(f: CaseFacts, main: TicketFacts | undefined, now: Date, forPlace = false): string {
  const tz = f.timeZone;
  const closedAt = f.closedAt!;
  let ended: string;
  // On the apartment's own page the apartment did not move: the guest did. Staff only.
  if (f.movedTo) ended = `${forPlace ? `${f.guest ? firstName(f.guest.name) : "The guest"} moved` : "Moved"} to ${f.movedTo.unitCode} at ${clock(f.movedTo.at, tz)}.`;
  else if (f.solvedByFixie) ended = f.guest ? `Fixie solved it alone with ${f.guest.name} at ${clock(closedAt, tz)}. No team needed.` : `Closed at ${clock(closedAt, tz)}. No team needed.`;
  else {
    const by = f.closedBy;
    const who = guestConfirmed(f) ? `${firstName(f.guest!.name)} confirmed` : by && (by.type === "staff" || by.type === "owner") ? `${by.name} closed it` : "Closed";
    const open = openWork(f);
    const fixedAt = main?.doneAt ?? closedAt;
    ended = open.length ? `${who} at ${clock(closedAt, tz)}.` : `Fixed in ${duration(fixedAt.getTime() - f.createdAt.getTime())}. ${guestConfirmed(f) ? `${f.guest!.name} confirmed` : who} at ${clock(closedAt, tz)}.`;
  }
  const open = openWork(f);
  if (!open.length) return ended;
  const t = open.find((x) => x.status === "blocked") ?? open.find((x) => x.status === "todo" && !x.assignee) ?? open[0]!;
  // After a move with the apartment's work still open: the apartment, its next guests, the work.
  if (f.movedTo && !forPlace) {
    const w = main && open.includes(main) ? main : t;
    return `${apartmentHeadline(f, now)}. ${apartmentState(f, w, now)}${open.length > 1 ? ` And ${open.length - 1} more.` : ""}`;
  }
  const state =
    t.status === "blocked" ? "it is blocked" : t.status === "todo" && !t.assignee ? "nobody has taken it yet" : t.dueAt && t.dueAt < now ? `it was due ${when(t.dueAt, now, tz)}` : `${workerOf(t)} has it`;
  return `${ended} Still open: “${t.title}”, ${state}.${open.length > 1 ? ` And ${open.length - 1} more.` : ""}`;
}

const OPEN_WORK: C.TicketStatus[] = ["todo", "acknowledged", "in_progress", "blocked"];
const openWork = (f: CaseFacts) => f.tickets.filter((t) => OPEN_WORK.includes(t.status) && t.playbookStep !== "guest_asked_for_person");

/** A case with no work job, only the money hand-over or a job to pay a refund: its state is the refund's. */
export function refundOnly(f: Pick<CaseFacts, "guest" | "tickets" | "documents" | "refundMarks">): boolean {
  if (!f.guest) return false;
  if (!f.tickets.every((t) => t.playbookStep === "guest_asked_for_person" || t.playbookStep?.startsWith("pay_refund:"))) return false;
  return f.documents.some((d) => d.kind === "compensation") || !!f.refundMarks?.length;
}

const dayLong = (d: Date, tz: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: tz }).format(d);

/**
 * Where a refund-only case stands, for its row and its header: "Refund of €60 sent at 14:51.
 * To pay by 4 December." → "Paid on 2 December."; "No refund, said Lena."; "Waits for Jonas: €180."
 * Null while nothing is decided (the need says it) or for a case with work.
 */
export function refundStateOf(f: CaseFacts): { status: string; line: string } | null {
  if (!refundOnly(f)) return null;
  const tz = f.timeZone;
  const refunds = f.documents.filter((d) => d.kind === "compensation");
  const waiting = refunds.find((d) => d.status === "waiting_lead");
  if (waiting) {
    const who = (waiting.waitingFor ?? []).map((l) => firstName(l.name)).join(" or ") || "a lead";
    return { status: `Waiting for ${who}`, line: `Waits for ${who}: ${eur((waiting.amountCents ?? 0) / 100)}.` };
  }
  const sent = refunds.filter((d) => d.status === "sent" && d.sentAt).sort((a, b) => a.sentAt!.localeCompare(b.sentAt!)).at(-1);
  const settled = (f.refundMarks ?? []).filter((m) => m.kind === "decided").sort((a, b) => a.at.getTime() - b.at.getTime()).at(-1);
  // A refund sent stays the case's state (it is to pay, or paid); a "No refund" said after it answers a
  // further ask and is said after it.
  const by = settled?.by ? firstName(settled.by) : "a colleague";
  if (settled && !sent) {
    return settled.outcome === "not_a_request" ? { status: "No refund asked", line: `Not a refund request, said ${by}.` } : { status: "No refund", line: `No refund, said ${by}.` };
  }
  if (!sent) return null;
  const after = settled && settled.at.getTime() > Date.parse(sent.sentAt!) ? (settled.outcome === "not_a_request" ? ` Not a refund request, said ${by}.` : ` No more refund, said ${by}.`) : "";
  const amount = eur((sent.amountCents ?? 0) / 100);
  if (sent.undelivered || sent.waitingFor?.length) return { status: "Refund sent", line: sent.line };
  const pay = [...f.tickets].filter((t) => t.playbookStep?.startsWith("pay_refund:")).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).at(-1);
  if (pay?.status === "done") return { status: "Paid", line: `Paid on ${dayLong(pay.doneAt ?? pay.createdAt, tz)}.${after}` };
  const due = pay?.dueAt ? ` To pay by ${dayLong(pay.dueAt, tz)}.` : "";
  return { status: "Refund sent", line: `Refund of ${amount} sent at ${clock(new Date(sent.sentAt!), tz)}.${due}${after}` };
}

/**
 * One plain sentence on where the case stands (the board's row, the panel's status sentence).
 * `forPlace`: said on the apartment's page (the console's Apartments), where a move names who moved.
 */
export function caseLine(f: CaseFacts, stage: C.CaseStage, need: NeedsYou | null, main: TicketFacts | undefined, now: Date, opts: { forPlace?: boolean; yours?: boolean } = {}): string {
  const tz = f.timeZone;
  // "your" only when the move is the viewer's.
  const your = opts.yours === false ? "an" : "your";
  // After a move, a quiet row is about the apartment and its next guests; a paper waiting for
  // the viewer's own OK still says so.
  if (f.movedTo && f.closedAt && !opts.forPlace && openWork(f).length && (!need || (need.reason !== "guest_waiting" && opts.yours === false))) return closedLine(f, main, now);
  // A paper waiting for an OK is what the person has to know, closed case or not.
  if (need?.reason === "document") {
    // A refund that waits for a lead says who asked for how much: "Lena asks to refund €180. Fixie suggested €45."
    // Everyone but the lead reads where a refund-only case's refund stands ("Waits for Jonas: €180.").
    const r = need.document?.kind === "compensation" && opts.yours === false ? refundStateOf(f) : null;
    if (r) return r.line;
    if (need.document?.status === "waiting_lead" || (need.document?.kind === "compensation" && need.document.status === "sent" && need.document.waitingFor?.length)) return need.document.line;
    const paper = need.document ? `${need.document.title} waits for ${your} OK.` : `A document waits for ${your} OK.`;
    const t = need.alsoUntaken;
    return t ? `${paper} Nobody has taken “${t.title}” yet.` : paper;
  }
  // A refund-only case says where its refund stands, not a repair it never had; also to
  // everyone but the lead while the refund waits for them ("Waits for Jonas: €180.").
  if (!need) {
    const r = refundStateOf(f);
    if (r) return r.line;
  }
  if (f.closedAt && f.kind === DOCUMENT_REQUEST) return requestLine(f, tz);
  if (f.closedAt) return closedLine(f, main, now, opts.forPlace);
  if (need) {
    const t = need.ticket;
    switch (need.reason) {
      case "guest_waiting": {
        const g = firstName(f.guest?.name ?? "The guest");
        // A danger called a person: what the guest reported, and that nobody has written yet.
        if (need.calledFor) return `${need.calledFor} at ${clock(need.since, tz)}, ${ago(need.since, now)}. Nobody has written to ${g} yet.`;
        // The real reason Fixie pulled a person in: "asked for a person" only when they did.
        if (need.handoverKind === "money") return `${g} asked for a refund at ${clock(need.since, tz)}, ${ago(need.since, now)}.`;
        return need.askedForPerson
          ? `${g} asked for a person at ${clock(need.since, tz)}, ${ago(need.since, now)}.`
          : `${g} wrote at ${clock(need.since, tz)}, ${ago(need.since, now)}. Nobody has answered.`;
      }
      case "blocked": {
        if (need.guestDecision && t)
          return opts.yours === false ? `Waits for ${deciderName(need)} to decide: move, refund or leave it.` : guestLivesWithHold(f, t, f.guest?.name ?? f.placeGuest?.name ?? "The guest", now);
        if (t && timedHold(t)) return holdLine(f, t, now);
        const a = pendingApproval(t);
        if (a) return `The owner has to approve ${eur(a.amountEur)} first.`;
        if (declinedNow(t)) return ownerDeclined(t!);
        return `Blocked since ${since(need.since, now, tz)}.${t?.blockReason ? ` ${sentence(t.blockReason)}` : ""}`;
      }
      case "late":
        return `It was due ${when(need.since, now, tz)}, ${ago(need.since, now)}.`;
      case "decision":
        return need.suggestion ? `Fixie suggests ${suggestionPhrase(need.suggestion, f.tickets)}. It waits for ${opts.yours === false ? "a" : "your"} yes or no.` : "Fixie suggests something.";
      case "not_fixed":
        return t ? notFixedLine(f, t, now) : `${firstName(f.guest?.name ?? "The guest")} says it is not fixed.`;
      case "unassigned":
        // Urgent work nobody has taken says what the guest is living through.
        if (need.rank === 0 && t) return urgentUntaken(f, t, need.followUp);
        return `Nobody has taken ${need.followUp && t ? `“${t.title}”` : "it"} yet.${t ? dueSentence(t, f, now) : ""}`;
    }
  }
  if (!main) return f.guest ? talkingTo(f, f.guest.name) : "No work has been opened yet.";
  switch (stage) {
    case "reported":
      return `Nobody has taken it yet.${dueSentence(main, f, now)}`;
    case "assigned":
      // Assigned is not accepted: say so, and nothing about what the guest was told.
      return main.status === "todo" ? `${workerOf(main)} has it and has not accepted yet.` : `${workerOf(main)} accepted it.${guestClause(f)}`;
    case "in_progress":
      // Work done in the chat is no visit: "done by", never "arrives".
      if (main.eta && doneInChat(main)) return `${doneByWhen(workerOf(main), main.eta, now, tz)}.${guestClause(f)}`;
      return main.eta ? `${arrivesWhen(workerOf(main), main.eta, now, tz)}.${guestClause(f)}` : `${workerOf(main)} is working on it.${guestClause(f)}`;
    case "fixed": {
      const at = main.doneAt ? ` ${when(main.doneAt, now, tz)}` : "";
      return f.guest ? `Fixed${at}. Waiting for ${f.guest.name} to confirm.` : `Fixed${at}. Nobody has closed the case yet.`;
    }
    case "confirmed":
      return "Fixed and confirmed.";
  }
}

/**
 * Urgent work nobody has taken: "Nobody has taken it. Guest is outside and cannot get in.
 * James wrote: “My phone is at 8%, please hurry”" — the work's own first line, then the guest's urgent
 * detail when one says it. Never a suggestion about it.
 */
export function urgentUntaken(f: CaseFacts, t: TicketFacts, followUp = false): string {
  // The work's first sentence says what the guest lives through; the rest is how to do it.
  const what = t.description.split("\n")[0]?.trim().split(/(?<=[.!?])\s+/)[0];
  const head = followUp ? `Nobody has taken “${t.title}”.` : "Nobody has taken it.";
  return [head, what ? sentence(what) : "", f.urgentDetail ? sentence(f.urgentDetail) : ""].filter(Boolean).join(" ");
}

/**
 * The guest says it is not fixed after the job was marked done: "Mei says it is not fixed.
 * Tom marked it done at 09:46." Who marked it and when, as far as the record says.
 */
export function notFixedLine(f: CaseFacts, t: TicketFacts, now: Date): string {
  const g = f.guest ? firstName(f.guest.name) : "The guest";
  const nf = t.notFixed;
  const who = nf?.doneBy ? firstName(nf.doneBy) : t.assignee ? firstName(t.assignee) : t.teamName;
  const at = nf?.doneAt ? ` ${dayOffset(nf.doneAt, now, f.timeZone) === 0 ? `at ${clock(nf.doneAt, f.timeZone)}` : when(nf.doneAt, now, f.timeZone)}` : "";
  return `${g} says it is not fixed. ${who} marked it done${at}.`;
}

/** The board's top card: a headline and one or two sentences. */
export function needsYouText(f: CaseFacts, need: NeedsYou, now: Date, opts: { yours?: boolean } = {}): { headline: string; body: string } {
  const tz = f.timeZone;
  const t = need.ticket;
  // After a move the row is about the apartment and its next guests.
  if (moved(f) && need.reason !== "guest_waiting") {
    const inner = needsYouText({ ...f, movedTo: null, guestNowIn: null, guest: null, staying: null }, need, now, opts);
    if (need.reason === "blocked" && t && need.guestDecision)
      return { headline: apartmentHeadline(f, now), body: opts.yours === false ? `Waits for ${deciderName(need)} to decide: move, refund or leave it.` : guestLivesWithHold(f, t, f.placeGuest?.name ?? "The guest", now) };
    return { headline: apartmentHeadline(f, now), body: need.reason === "blocked" && t ? apartmentState(f, t, now) : inner.body };
  }
  switch (need.reason) {
    case "guest_waiting": {
      const name = f.guest?.name ?? "The guest";
      const last = f.lastGuestMessage;
      // About money, the quote starts at the sentence that says it.
      const said = last ? ` ${firstName(name)} wrote ${when(last.at, now, tz)}${translatedFrom(last)}: ${quote(need.handoverKind === "money" ? fromMoneySentence(last.text) : last.text, last.joined ? 120 : 90)}` : "";
      return {
        // The kind is why a person was called; urgency on the board follows the work as it is now.
        // A danger says what the guest reported.
        headline: need.calledFor ? need.calledFor.replace(/^\S+/, name) : need.handoverKind === "money" ? `${name} asks for a refund` : need.askedForPerson ? `${name} asked for a person` : `${name} is waiting for an answer`,
        // The composer beside it shows Fixie's draft; the card does not say it again. Money asked under an
        // urgent call is the second sentence until it is decided.
        body: `${f.title} at ${f.place}.${said}${need.alsoRefund ? " Also asks for a refund." : ""}`,
      };
    }
    case "blocked": {
      if (need.guestDecision && t) {
        const name = moved(f) || !f.guest ? (f.placeGuest?.name ?? "The guest") : f.guest.name;
        // One person decides: everyone else reads who, and what.
        if (opts.yours === false) return { headline: `${f.title}, ${f.place}`, body: `Waits for ${deciderName(need)} to decide: move, refund or leave it.` };
        return { headline: `${f.title}, ${f.place}`, body: guestLivesWithHold(f, t, name, now) };
      }
      if (t && timedHold(t)) return { headline: `${f.title}, ${f.place}`, body: `${holdLine(f, t, now)}${whoIsAffected(f, now)}` };
      const a = pendingApproval(t);
      // About an approval, only its current state: never the block reason written when the owner was asked.
      const why = a
        ? `Blocked until the owner approves ${eur(a.amountEur)}. Asked ${ago(new Date(a.requestedAt), now)}.`
        : declinedNow(t)
          ? ownerDeclined(t!)
          : `Blocked since ${since(need.since, now, tz)}.${t?.blockReason ? ` ${sentence(t.blockReason)}` : ""}`;
      return { headline: `${f.title}, ${f.place}`, body: `${why}${whoIsAffected(f, now)}` };
    }
    case "late": {
      const who = t?.assignee ? `${firstName(t.assignee)} has it.` : "Nobody has taken it.";
      return { headline: `${f.title} is late, ${f.place}`, body: `${t?.teamName ?? "The team"} was due ${when(need.since, now, tz)}, ${ago(need.since, now)}. ${who}${whoIsAffected(f, now)}` };
    }
    // The headline names the case and where; the body says the need in one sentence (the panel's
    // callout or paper carries the title of the suggestion or the paper).
    case "decision":
      return { headline: `${f.title}, ${f.place}`, body: need.suggestion ? `Fixie suggests ${suggestionPhrase(need.suggestion, f.tickets)}.` : "Fixie suggests something." };
    case "document":
      if (need.document?.status === "waiting_lead" || (need.document?.kind === "compensation" && need.document.status === "sent" && need.document.waitingFor?.length))
        return { headline: `${f.title}, ${f.place}`, body: need.document.line };
      return { headline: `${f.title}, ${f.place}`, body: `${need.document ? `The ${lowerFirst(need.document.title)}` : "A document"} waits for ${opts.yours === false ? "an" : "your"} OK.` };
    case "not_fixed":
      return { headline: `${f.title}, ${f.place}`, body: t ? notFixedLine(f, t, now) : `${firstName(f.guest?.name ?? "The guest")} says it is not fixed.` };
    case "check_before_repair":
      return { headline: `${f.title}, ${f.place}`, body: repairAfterCheckLine(f, need, now) };
    case "unassigned":
      if (need.rank === 0 && t) return { headline: `${f.title}, ${f.place}`, body: `${urgentUntaken(f, t, need.followUp)}${dueSentence(t, f, now)}` };
      return {
        headline: `${f.title}, ${f.place}`,
        body:
          (need.followUp || f.closedAt) && t
            ? `“${t.title}” still needs someone: nobody has taken it yet.${dueSentence(t, f, now)} ${placeNow(f, now)}`
            : `Nobody has taken it yet.${t ? dueSentence(t, f, now) : ""} ${placeNow(f, now)}`,
      };
  }
}

// ---------------------------------------------------------------------------------------------
// The case panel

/** "Mei Rossi · BER-MIT-101 · checks out tomorrow 11:00", "Linienstraße 112 · 2 guests arrive tomorrow". */
export function subtitle(f: CaseFacts, now: Date): string {
  const tz = f.timeZone;
  if (f.guest && f.guestNowIn) return `${f.guest.name} · now in ${f.guestNowIn}, moved from ${f.unitCode}`;
  if (f.guest) {
    const out = f.guest.checkOut;
    const n = dayOffset(out, now, tz);
    // A stay that is over says when it ended (an old case, e.g. one a playbook was learned from).
    const ended = `checked out ${n === 0 ? `today at ${clock(out, tz)}` : n === -1 ? "yesterday" : `on ${dayMonth(out, tz)}`}`;
    const stay = f.partnerName ?? (out <= now ? ended : n <= 1 ? `checks out ${n <= 0 ? "today" : "tomorrow"} ${clock(out, tz)}` : `here until ${weekday(out, tz)}`);
    return `${f.guest.name} · ${f.unitCode} · ${stay}`;
  }
  if (f.wholeBuilding) {
    const next = nextArrivals(f, now);
    if (!next || dayOffset(next.at, now, tz) > 1) return `${f.place} · no arrivals before ${dayWord(new Date(now.getTime() + 2 * DAY), now, tz)}`;
    return `${f.place} · ${next.people === 1 ? "1 guest arrives" : `${next.people} guests arrive`} ${next.day}`;
  }
  return `${f.place} · ${occupancy(f, now).replace(/^is /, "").replace(/^has /, "")}`;
}

/**
 * The bold start of the status sentence and its tone. "Waiting for you" only when the next move is the
 * viewer's; a named other person: "Waiting for Lena"; work nobody has taken that is not the
 * viewer's to take: "Nobody has taken it". Without `next` (an older caller) a need is the viewer's.
 */
export function statusOf(
  f: CaseFacts,
  stage: C.CaseStage,
  need: NeedsYou | null,
  next?: { group: "you" | "other" | "none"; name: string | null; waits: { kind: string } } | null,
): { status: string; statusTone: "plain" | "waiting" | "stuck" } {
  // A refund-only case: the refund's state.
  if (!need) {
    const r = refundStateOf(f);
    if (r) return { status: r.status, statusTone: "plain" };
  }
  // Closed with work still open: what it needs from the viewer, like any case; else the guest's part is done.
  if (f.closedAt && !openWork(f).length && !need) return { status: "Closed", statusTone: "plain" };
  // After a move, the repair's state: on hold with a time waits for nobody.
  if (f.closedAt && !need) return { status: openWork(f).some((t) => t.status === "blocked") ? "On hold" : "Follow-up work", statusTone: "plain" };
  // On hold says which kind: waiting for a decision is waiting for the owner.
  if (need?.reason === "blocked" && need.ticket?.ownerApproval?.status === "pending") return { status: "Waiting for the owner", statusTone: "stuck" };
  if (need?.reason === "blocked" && need.guestDecision) {
    // A refund drafted since this hold began is not sent: it stays the colleague's. One that waits
    // for a lead is no longer this need (`guestDecisionOf`): the lead's paper is.
    const drafted = !!need.refundDrafted;
    return { status: drafted ? "Refund drafted, not sent" : next && next.group !== "you" && next.name ? `Waiting for ${next.name}` : "On hold", statusTone: "waiting" };
  }
  // A hold with a time given during it says so, as its step does.
  if (need?.reason === "blocked" && need.ticket && timedHold(need.ticket)) return { status: "On hold", statusTone: "stuck" };
  if (need?.reason === "blocked" && declinedNow(need.ticket)) return { status: "Declined", statusTone: "stuck" };
  if (need?.reason === "blocked") return { status: "Blocked", statusTone: "stuck" };
  if (need?.reason === "late") return { status: "Late", statusTone: "stuck" };
  if (need && (!next || next.group === "you")) return { status: "Waiting for you", statusTone: "waiting" };
  if (need?.reason === "unassigned" && next?.waits.kind === "team") return { status: "Nobody has taken it", statusTone: "plain" };
  if (need && next?.name) return { status: `Waiting for ${next.name}`, statusTone: "plain" };
  if (f.closedAt) return { status: openWork(f).some((t) => t.status === "blocked") ? "On hold" : openWork(f).length ? "Follow-up work" : "Closed", statusTone: "plain" };
  // A job on hold with a time waits for nobody, and is still on hold.
  if (openWork(f).some((t) => t.status === "blocked")) return { status: "On hold", statusTone: "plain" };
  return { status: STAGE_LABEL[stage], statusTone: "plain" };
}

/** The name of a step in the checklist. */
export function stepLabel(f: CaseFacts, stage: C.CaseStage): string {
  if (f.kind === DOCUMENT_REQUEST) return REQUEST_STEPS[stage];
  if (stage !== "confirmed") return STAGE_LABEL[stage];
  // "Confirmed by Anna" only when the guest confirmed (or still can); otherwise it was closed.
  if (f.guest && (!f.closedAt || guestConfirmed(f))) return `Confirmed by ${firstName(f.guest.name)}`;
  return "Closed";
}

/** The guest said it is fixed (through the concierge). */
export const guestConfirmed = (f: Pick<CaseFacts, "closedBy" | "guest">) =>
  !!f.guest && !!f.closedBy && (f.closedBy.type === "guest" || (f.closedBy.type === "agent" && f.closedBy.agentId === "concierge"));

/** One sentence under a step that has happened or is happening now. */
export function stepDetail(f: CaseFacts, stage: C.CaseStage, main: TicketFacts | undefined, current: boolean, now: Date): string | null {
  const g = f.guest ? firstName(f.guest.name) : null;
  if (f.kind === DOCUMENT_REQUEST) {
    if (stage === "reported") return `${g ?? "The guest"} asked for it: ${sentence(f.summary)}`;
    if (stage === "assigned") return "Fixie filled it in from the booking.";
    if (stage === "in_progress") return f.closedAt ? null : "It waits for your OK in Documents.";
    if ((stage === "fixed" || stage === "confirmed") && f.closedAt) return requestLine(f, f.timeZone);
    return null;
  }
  switch (stage) {
    case "reported":
      if (current && main && !main.assignee) return `${main.teamName} has it. Nobody has taken it yet.`;
      if (current && !main) return g ? talkingTo(f, g) : "No work has been opened yet.";
      if (g) return f.firstGuestMessage ? `${g} told Fixie: ${quote(f.firstGuestMessage.text)}` : `${g} told Fixie.`;
      return f.opener ? `${f.opener} reported it: ${sentence(f.summary)}` : sentence(f.summary);
    case "assigned": {
      if (!main) return null;
      const who = main.acceptedBy?.name ?? main.assignee;
      if (!who) return main.teamName;
      if (main.acceptedBy) return `${main.teamName}. ${who} accepted it.`;
      // Given by someone else (a lead): say who gave it.
      if (main.assignedBy && main.assignee && main.assignedBy !== main.assignee) return `${main.teamName}. ${firstName(main.assignedBy)} gave it to ${firstName(main.assignee)}.`;
      return `${main.teamName}. ${who} took it.`;
    }
    case "in_progress": {
      if (!main) return null;
      const told = g && main.guestFacing && main.etaSetAt ? ` ${g} was told at ${clock(main.etaSetAt, f.timeZone)}.` : "";
      // A step that is over is said in the past: once the job is done (or called off) nobody
      // "is working on it" or "is on the way" any more.
      // A job called off before anyone accepted or started it was not worked on: say that instead.
      if (!current && main.status === "cancelled" && !main.acceptedAt && !main.startedAt) return "It was called off before anyone started.";
      if (!current && (main.status === "done" || main.status === "cancelled")) return `${workerOf(main)} worked on it.${told}`;
      // The same words as the viewer's own line: the day too when it is not today.
      if (main.eta && doneInChat(main)) return `${doneByWhen(workerOf(main), main.eta, now, f.timeZone)}.${told}`;
      // A passed time is not "on the way": the step's note says when they were expected.
      return main.eta ? (main.eta > now ? `${workerOf(main)} is on the way.${told}` : `${arrivesWhen(workerOf(main), main.eta, now, f.timeZone)}.${told}`) : `${workerOf(main)} is working on it.`;
    }
    case "fixed":
      return main ? `${main.doneBy ?? workerOf(main)} marked it fixed.` : null;
    case "confirmed": {
      const by = f.closedBy;
      if (f.movedTo) return `Moved to ${f.movedTo.unitCode} at ${clock(f.movedTo.at, f.timeZone)}.`;
      if (by && (by.type === "guest" || (by.type === "agent" && by.agentId === "concierge")) && g) return `${g} confirmed it is fixed.`;
      if (by && (by.type === "staff" || by.type === "owner")) return `${by.name} closed the case.`;
      return "The case is closed.";
    }
  }
}

/**
 * The time the job spent blocked, once it is past it: said once, on the In progress step, with
 * the reason the technician gave. "Blocked 02:37 to 02:49: Heat exchanger is cracked, needs a new one."
 * Two stretches are both said; more, how many and the last one. Empty when it was never blocked.
 */
export function blockedHistory(t: Pick<TicketFacts, "blocks"> & Partial<Pick<TicketFacts, "assignee" | "acceptedBy" | "teamName">>, now: Date, tz: string): string {
  const span = (b: TicketFacts["blocks"][number]) => `${whenShort(b.from, now, tz)} to ${dayOffset(b.from, now, tz) === dayOffset(b.to, now, tz) ? clock(b.to, tz) : whenShort(b.to, now, tz)}`;
  // A block the owner's yes ended: what they approved, and that the job went back to the team.
  // The person who has it by first name; else "the team" (the step already names the team: said once).
  const who = t.assignee ?? t.acceptedBy?.name ?? null;
  const back = who ? firstName(who) : "the team";
  const why = (b: TicketFacts["blocks"][number]) => {
    const r = b.reason ? noteSentence(b.reason) : null;
    const approved = b.approved ? ` The owner approved ${eur(b.approved.amountEur)} at ${clock(b.approved.at, tz)}, and the job went back to ${back}.` : "";
    if (b.approved && !r) return `${b.approved.asked ? " for the owner's OK." : "."}${approved}`;
    return `${r ? `: ${r}` : "."}${approved}`;
  };
  const all = t.blocks;
  if (!all.length) return "";
  if (all.length === 1) return `Blocked ${span(all[0]!)}${why(all[0]!)}`;
  if (all.length === 2) return `Blocked ${span(all[0]!)}${why(all[0]!)} Blocked again ${span(all[1]!)}${why(all[1]!)}`;
  const last = all.at(-1)!;
  return `Blocked ${all.length} times, the last ${span(last)}${why(last)}`;
}

/** The Fixed step of a repair done after the guest was moved: "Debug Tech fixed it at 18:30." */
export function fixedBy(f: CaseFacts, t: TicketFacts): string {
  const at = t.doneAt ? ` at ${clock(t.doneAt, f.timeZone)}` : "";
  return `${t.doneBy ?? workerOf(t)} fixed it${at}.`;
}

/** Under the move: who moved the guest ("Lena moved Mei."), when a person did. */
export function moveDetail(f: CaseFacts): string | null {
  const by = f.closedBy;
  const g = f.guest ? firstName(f.guest.name) : "the guest";
  return by && (by.type === "staff") ? `${firstName(by.name)} moved ${g}.` : null;
}

/**
 * The detail of the step that is now or stuck: only the one fact no callout and no note says.
 * The callout says what is needed or expected now; the note says when.
 */
export function currentStepDetail(f: CaseFacts, stage: C.CaseStage, main: TicketFacts | undefined, state: "now" | "stuck", blocked: boolean, now: Date): string | null {
  if (!main) return null; // self-serve: the callout says Fixie is helping
  if (blocked) {
    // Why the job is blocked: the reason given when it was blocked (the technician's), also while the
    // owner is asked; a later estimate's note never replaces it. Without such a reason (an
    // estimate alone blocked it) the estimate's note says what the work needs: the owner-approval
    // callout shows the amount, not the note. Never both. As written: capital first, one full stop.
    if (main.blockReason) return noteSentence(main.blockReason);
    if (pendingApproval(main) || declinedNow(main)) return main.estimateNote ? noteSentence(main.estimateNote) : null;
    return null;
  }
  // Late: no callout says when it was due.
  if (state === "stuck") return main.dueAt ? `It was due ${when(main.dueAt, now, f.timeZone)}.` : null;
  switch (stage) {
    case "reported":
      // Untaken: the "Who takes this?" callout says nobody has; the step names the team.
      return main.assignee ? stepDetail(f, stage, main, true, now) : `${main.teamName}.`;
    case "in_progress":
      // With an arrival time the note has the time and the callout the rest.
      return main.eta ? null : stepDetail(f, stage, main, true, now);
    default:
      return stepDetail(f, stage, main, true, now);
  }
}

const lowerFirst = (s: string) => (s ? s[0]!.toLowerCase() + s.slice(1) : s);

/**
 * "gas valve is dead.." → "Gas valve is dead.": first letter upper case, exactly one full stop (a
 * question, an exclamation or a trailing "…" keeps its own mark: `endSentence`). Null when the note is only punctuation ("...").
 */
export const noteSentence = (note: string): string | null => {
  const t = note.trim();
  if (!/[\p{L}\p{N}]/u.test(t)) return null;
  return endSentence(`${t[0]!.toUpperCase()}${t.slice(1)}`);
};


/** Beside the current step: "arrives 23:09" ("done by 19:15" for work in the chat), "since 19:40", "6 minutes over", "due tomorrow 12:00". */
export function stepNote(f: CaseFacts, stage: C.CaseStage, t: TicketFacts | undefined, state: "now" | "stuck", blocked: boolean, now: Date): string | null {
  const tz = f.timeZone;
  if (state === "stuck" && t) {
    if (blocked) return t.blockedAt ? `since ${whenShort(t.blockedAt, now, tz)}` : null;
    return t.dueAt ? over(t.dueAt, now) : null;
  }
  if (!t) return null;
  // A time that has passed is not said as coming: a due time as "N minutes over", an arrival as expected.
  if (stage === "reported" && t.dueAt) return t.dueAt > now ? `due ${whenShort(t.dueAt, now, tz)}` : over(t.dueAt, now);
  if (stage === "in_progress" && t.eta) {
    const at = whenShort(t.eta, now, tz);
    if (t.eta > now) return doneInChat(t) ? `done by ${at}` : `arrives ${at}`;
    return doneInChat(t) ? `expected done by ${at}` : `expected ${at}`;
  }
  if (stage === "fixed" && f.guest) return `waiting for ${firstName(f.guest.name)}`;
  return null;
}

/** "Nothing needed from you" callout. */
export function nothingNeeded(f: CaseFacts, stage: C.CaseStage, main: TicketFacts | undefined): string {
  // A paper the guest asked for: no fix, no steps to help with.
  if (f.kind === DOCUMENT_REQUEST) return f.closedAt ? requestLine(f, f.timeZone) : "The paper waits for your OK in Documents.";
  if (f.guest) {
    const g = firstName(f.guest.name);
    if (!main && f.conversation.mode !== "agent") return talkingTo(f, g);
    if (!main) return `Fixie is helping ${g} with the steps that usually fix this, and tells you if a person is needed.`;
    const person = f.conversation.mode !== "agent";
    // Fixie asks "is it fixed?" in the chat whoever answers, and the guest's tapped answer counts.
    if (stage === "fixed") return main.doneAt ? `Fixie asked ${g} at ${clock(main.doneAt, f.timeZone)} whether it works. Waiting for the answer.` : `Fixie asked ${g} whether it works. Waiting for the answer.`;
    // The work is the conversation itself: nobody "arrives".
    if (main.team === "guest_communication") {
      if (person) return `${talkingTo(f, g)} Close the case once ${g} confirms.`;
      return `Fixie keeps ${g} posted while ${workerOf(main)} works on it, and asks ${g} to confirm once it is fixed.`;
    }
    if (person) return `Fixie tells ${g} when ${workerOf(main)} arrives. Close the case once ${g} confirms.`;
    return `Fixie tells ${g} when ${workerOf(main)} arrives, and asks ${g} to confirm once it is fixed.`;
  }
  if (!main) return "No work has been opened yet.";
  if (stage === "fixed") return "The work is done. Close the case once it is checked.";
  return `${workerOf(main)} has it. Close the case once it is fixed.`;
}

/** The "unassigned" callout's body. */
export function unassignedBody(f: CaseFacts, t: TicketFacts, now: Date): string {
  const what = t.description.split("\n")[0]?.trim() || f.summary;
  return `${sentence(what)}${dueSentence(t, f, now)}`;
}

/**
 * A colleague who could take the work, with one line on what they really have: guests waiting
 * for them and open jobs ("2 guests waiting, 1 open job"); one open job alone says which and until
 * when; "No open work right now" only when both are none.
 */
export function candidateNote(busyWith: { title: string; place: string; eta: Date | null } | null, now: Date, tz: string, load?: { guests: number; jobs: number }): string {
  if (load && (load.guests > 0 || load.jobs > 1)) {
    const parts = [load.guests ? plural(load.guests, "guest") + " waiting" : "", load.jobs ? plural(load.jobs, "open job") : ""].filter(Boolean);
    return parts.join(", ");
  }
  if (!busyWith) return "No open work right now";
  // Say the place once: a title like "Lift out of order at Linienstraße 112" already has it.
  const where = busyWith.place && !busyWith.title.includes(busyWith.place) ? ` at ${busyWith.place}` : "";
  // A passed time is not "until about": they were expected to be done then.
  if (busyWith.eta && busyWith.eta <= now) return `On ${busyWith.title}${where}, expected done ${when(busyWith.eta, now, tz)}`;
  return busyWith.eta ? `On ${busyWith.title}${where} until about ${whenShort(busyWith.eta, now, tz)}` : `On ${busyWith.title}${where}`;
}

/**
 * One job on an apartment's page: who has it, then its time. A blocked job says since when
 * and why ("Part arrives Saturday. Since 02:37."; the row's word says "On hold"), and never a due time:
 * that time stopped holding when the job was blocked. While the owner is asked or has said no, that.
 */
export function placeJobLine(t: TicketFacts, now: Date, tz: string): string {
  const who = t.assignee ? `${t.assignee} has it.` : `${t.teamName}: nobody has taken it yet.`;
  // The row's word says "On hold" already: the sentence says why and since, once (DESIGN.md).
  if (t.status === "blocked") return `${who} ${blockedClause(t, now, tz, false)}`;
  return `${who}${t.dueAt && OPEN_WORK.includes(t.status) ? dueWhen(t.dueAt, now, tz) : ""}`;
}

/**
 * A job on hold, without a time: waiting for the owner, the owner's no, or why and since when ("on
 * hold": member rules' words). `sayHold`: false where the row's word says "On hold" already.
 */
function blockedClause(t: TicketFacts, now: Date, tz: string, sayHold = true): string {
  const a = pendingApproval(t);
  if (a) return sayHold ? `On hold until the owner approves ${eur(a.amountEur)}.` : `Waiting for the owner to approve ${eur(a.amountEur)}.`;
  if (declinedNow(t)) return ownerDeclined(t);
  const why = t.blockReason ? noteSentence(t.blockReason) : t.estimateNote ? noteSentence(t.estimateNote) : null;
  if (!sayHold) return [why, t.blockedAt ? `Since ${since(t.blockedAt, now, tz)}.` : null].filter(Boolean).join(" ") || "Nobody can go on with it yet.";
  const at = t.blockedAt ? ` since ${since(t.blockedAt, now, tz)}` : "";
  return `On hold${at}${why ? `: ${why}` : "."}`;
}

/** A follow-up job under the fix: "Local team Berlin. Due tomorrow at 14:00, the next guest arrives at 15:00." */
export function nextLine(f: CaseFacts, t: TicketFacts, now: Date): string {
  const tz = f.timeZone;
  // The next arrival matters to work in the apartment, not to paying a refund.
  const arrival = f.arrivals[0] && !t.playbookStep?.startsWith("pay_refund:") ? `, the next guest arrives ${when(f.arrivals[0].checkIn, now, tz)}` : "";
  // Nobody has it: say so, also when it has a due time.
  const untaken = OPEN_WORK.includes(t.status) && t.status === "todo" && !t.assignee;
  // A blocked job's due time stopped holding: it says it is blocked and why, no time.
  if (t.status === "blocked") return `${t.teamName}. ${blockedClause(t, now, tz)}`;
  if (t.dueAt) return `${t.teamName}${untaken ? ": nobody has taken it yet" : ""}.${dueWhen(t.dueAt, now, tz).replace(/\.$/, "")}${arrival}.`;
  return `${t.teamName}. ${t.assignee ? `${firstName(t.assignee)} has it.` : "Nobody has taken it yet."}`;
}

// ---------------------------------------------------------------------------------------------
// Guests only chatting

const TOPICS: [RegExp, string][] = [
  [/check[\s-]?out/i, "Late check-out"],
  [/check[\s-]?in/i, "Early check-in"],
  [/\bpark/i, "Where to park"],
  [/luggage|suitcase|\bbags?\b/i, "Luggage"],
  [/password|wi-?fi code/i, "Wi-Fi password"],
  [/airport|taxi|train|station/i, "Getting around"],
  [/restaurant|dinner|breakfast|\beat\b/i, "Where to eat"],
  [/towel|sheets|linen/i, "Towels and linen"],
];

/** What a guest is asking about, in two or three words. */
export function topicOf(text: string): string {
  const hit = TOPICS.find(([re]) => re.test(text));
  if (hit) return hit[1];
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const short = words.slice(0, 5).join(" ").replace(/[,.;:!?]+$/, "");
  return words.length > 5 ? `${short}…` : short;
}

/** A guest who waits in a conversation without a case: the card's headline, body and line. */
export function chatWaitingText(guestName: string, place: string, last: { text: string; at: Date; from?: string; original?: string; joined?: boolean } | null, since: Date, now: Date, tz: string): { headline: string; body: string; line: string } {
  const g = firstName(guestName);
  return {
    headline: `${guestName} is waiting for an answer`,
    body: last ? `At ${place}, ${g} wrote ${when(last.at, now, tz)}${translatedFrom(last)}: ${quote(last.text, last.joined ? 120 : 90)}` : `At ${place}, ${g} wrote ${when(since, now, tz)}.`,
    line: `${g} wrote at ${clock(since, tz)}, ${ago(since, now)}. Nobody has answered.`,
  };
}

/** "Omar Haddad asked at 22:12. Fixie answered." */
export function chattingLine(guestName: string, askedAt: Date, answeredBy: string | null, answering: boolean, now: Date, tz: string, asked: { original?: string; from?: string } = {}): string {
  return `${guestName} asked ${when(askedAt, now, tz)}${translatedFrom(asked)}. ${answeredBy ? `${answeredBy} answered.` : answering ? "Fixie is answering." : "Nobody has answered."}`;
}

/** Ends with a full stop, starts with a capital. */
function sentence(text: string): string {
  const t = text.trim();
  if (!t) return t;
  const s = t[0]!.toUpperCase() + t.slice(1);
  return /[.!?…”]$/.test(s) ? s : `${s}.`;
}

// ---------------------------------------------------------------------------------------------
// Teams

export interface TeamWords {
  people: C.TeamPerson[];
  leadId: string | null;
  onDutyId: string | null;
  about: string | null;
  /** The partner manager the team works for, if it is not the platform's own. */
  partnerName: string | null;
  timeZone: string;
}

/**
 * One sentence about a team's people: who is on duty or who leads, the others, what it looks after.
 * "Lena Meyer is on tonight." "Jonas Becker leads. Hannes Haas, Tom Weber." "Erik Lange. Lifts, hallways, shared heating."
 * "David Thaler. Works for Isar Homes."
 */
export function teamLine(t: TeamWords, now: Date): string {
  const name = (id: string | null) => t.people.find((p) => p.id === id)?.name ?? null;
  const onDuty = name(t.onDutyId);
  const lead = name(t.leadId);
  const others = t.people
    .filter((p) => p.id !== t.onDutyId && p.id !== t.leadId)
    .map((p) => p.name)
    .sort((a, b) => a.localeCompare(b));
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: t.timeZone }).format(now));
  const parts: string[] = [];
  if (onDuty) parts.push(`${onDuty} is on ${hour >= 18 || hour < 6 ? "tonight" : "today"}.`);
  if (lead) parts.push(`${lead} leads.`);
  if (others.length) parts.push(`${others.join(", ")}.`);
  if (t.about) parts.push(sentence(t.about));
  if (t.partnerName) parts.push(`Works for ${t.partnerName}.`);
  return parts.join(" ") || "Nobody is on this team yet.";
}

/** The one word for a team's work: the most urgent non-zero count. */
export function teamWord(w: C.TeamWork): { word: string; tone: "quiet" | "strong" | "alert" } {
  if (w.guestsWaiting) return { word: w.guestsWaiting === 1 ? "1 guest waiting" : `${w.guestsWaiting} guests waiting`, tone: "alert" };
  if (w.blocked) return { word: `${w.blocked} blocked`, tone: "alert" };
  if (w.late) return { word: `${w.late} late`, tone: "alert" };
  if (w.toPickUp) return { word: `${w.toPickUp} to pick up`, tone: "strong" };
  if (w.inProgress) return { word: `${w.inProgress} in progress`, tone: "quiet" };
  return { word: "Nothing open", tone: "quiet" };
}

/**
 * A closed document request says what happened to its papers: "Sent by Lena at 11:20." or "Not
 * needed." (never "Fixed in …").
 */
export function requestLine(f: Pick<CaseFacts, "documents">, tz: string): string {
  const decided = [...f.documents].filter((d) => d.status !== "planned").sort((a, b) => (a.updatedAt ?? "").localeCompare(b.updatedAt ?? "")).at(-1);
  if (!decided) return "Not needed.";
  if (decided.status === "dismissed") return "Not needed.";
  const by = decided.decidedBy && (decided.decidedBy.type === "staff") ? ` by ${firstName(decided.decidedBy.name)}` : "";
  return decided.sentAt ? `Sent${by} at ${clock(new Date(decided.sentAt), tz)}.` : `Sent${by}.`;
}

/** A document request's checklist: asked for a paper → sent or not needed. */
const REQUEST_STEPS: Record<C.CaseStage, string> = {
  reported: "Asked for a paper",
  assigned: "Written by Fixie",
  in_progress: "Waiting for an OK",
  fixed: "Sent or not needed",
  confirmed: "Closed",
};

/**
 * The "asked for a person" ticket's title, by why the person was called. Money is a refund in
 * what colleagues read, whatever word the guest used; urgency is what the guest said, true later too.
 */
export function handoverTitle(kind: C.HandoverKind, firstName: string): string {
  switch (kind) {
    case "money":
      return `${firstName} asks for a refund`;
    case "needs_answer":
      return `${firstName} is waiting for an answer`;
    case "urgent":
      return `${firstName} says it is urgent`;
    default:
      return `${firstName} asked for a person`;
  }
}

// ---------------------------------------------------------------------------------------------
// The Fix tab's decisions

/** "tonight" from 17:00 to 05:00 in the apartment, else "today". */
function partOfDay(now: Date, tz: string): "tonight" | "today" {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: tz }).format(now));
  return hour >= 17 || hour < 5 ? "tonight" : "today";
}

/**
 * What the guest is living with, said about them for guest communication, as a title (no full stop):
 * "Mei has no hot water tonight", "Jonas cannot get in". By playbook; any other problem by its title:
 * "Early check-in or late check-out for Mei".
 */
export function guestProblem(f: Pick<CaseFacts, "playbookId" | "title" | "guest" | "timeZone">, now: Date): string {
  const g = f.guest ? firstName(f.guest.name) : "the guest";
  const G = g[0]!.toUpperCase() + g.slice(1);
  const part = partOfDay(now, f.timeZone);
  switch (f.playbookId) {
    case "no_hot_water":
      return `${G} has no hot water ${part}`;
    case "no_heating":
      return `${G} has no heating ${part}`;
    case "locked_out":
      return `${G} cannot get in`;
    case "lost_key":
      return `${G} has lost a key`;
    case "wifi_down":
      return `${G} has no Wi-Fi`;
    case "noise_at_night":
      return `${G} hears noise from the neighbours`;
    case "unit_not_clean":
      return `${G} found the apartment not clean`;
    case "lift_out_of_order":
      return `The lift is out of order for ${g}`;
    default:
      return `${f.title.replace(/[.!?…]+$/, "")} for ${g}`;
  }
}

/** The first sentence of a reason: a callout says one sentence of why. */
export function firstSentenceOf(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const one = flat.split(/(?<=[.!?])\s+(?=[\p{Lu}“"])/u)[0] ?? flat;
  return endSentence(one);
}

/** The work the guest waits for, as one word: "the repair" (maintenance), else "the job". */
const workWord = (t: Pick<TicketFacts, "team">) => (t.team === "property_management" ? "the repair" : "the job");

/**
 * The one sentence under a suggestion that touches the guest, for guest communication: what
 * Fixie suggests, and while what, from the facts of the job the guest waits for. "Fixie suggests a
 * move to BER-KRZ-204 while the repair waits for the owner to approve €980."
 */
export function guestSuggestionSentence(f: Pick<CaseFacts, "tickets">, s: C.TicketSuggestion, tickets: Pick<TicketFacts, "key" | "title">[], main: TicketFacts | undefined, now: Date): string {
  const what = s.change.kind === "relocate" ? `a move to ${s.change.unitCode}` : s.change.kind === "create" ? `a new job, “${s.change.title}”,` : suggestionPhrase(s, tickets);
  let why = "";
  if (main && OPEN_WORK.includes(main.status)) {
    const w = workWord(main);
    const ask = main.ownerApproval;
    if (ask?.status === "pending") why = ` while ${w} waits for the owner to approve ${eur(ask.amountEur)}`;
    else if (declinedNow(main)) why = ` now that the owner declined ${eur(ask!.amountEur)} for ${w}`;
    else if (main.status === "blocked") why = ` while ${w} is on hold`;
    else if (main.status === "todo" && !main.assignee) why = ` while nobody has taken ${w} yet`;
    else if (main.eta && main.eta > now) why = ` until ${w} is done`;
  }
  return `Fixie suggests ${what}${why}`.replace(/,$/, "") + ".";
}

/** "Who takes “Inspect lock at MUC-SCH-102”?" */
export const whoTakes = (t: Pick<TicketFacts, "title">) => `Who takes “${t.title}”?`;

/** What every "Ask <worker>" question says about the job: how the api finds it again in the room. */
export const NOT_FIXED_MARK = "still does not work after it was marked done";
export const notFixedMark = (t: Pick<TicketFacts, "title">) => `“${t.title}” ${NOT_FIXED_MARK}`;

/** What someone might call a job's people in an @mention: the assignee's first name, the team kind, the team's name. */
const mentionNames = (t: Pick<TicketFacts, "assignee" | "team" | "teamName">) =>
  [t.assignee ? firstName(t.assignee) : null, t.team.split("_")[0], ...t.teamName.split(/\s+/)].filter((x): x is string => !!x).map((x) => x.toLowerCase());

/**
 * The guest said it is not fixed after the job was marked done: who marked it and when, what
 * the guest answered, who is asked (the assignee, else who marked it done, by first name) and the
 * name that @mentions this ticket's people only, or none.
 */
export function notFixedText(
  f: CaseFacts,
  t: TicketFacts,
): { title: string; body: string; worker: string; mention: string | null; question: string; quote?: { original: string; lang?: string } } | null {
  const r = t.notFixed;
  if (!r) return null;
  const g = f.guest ? firstName(f.guest.name) : "The guest";
  const who = t.assignee ?? r.doneBy;
  const worker = who ? firstName(who) : t.teamName;
  const marker = r.doneBy ? firstName(r.doneBy) : worker;
  const at = clock(r.doneAt ?? r.at, f.timeZone);
  const said = t.guestAnswer;
  const answer = said ? `${g} answered${translatedFrom(said)}: ${quote(said.text)}.` : `${g} answered that it still does not work.`;
  // Only a name that means this ticket's people and no other open one of the case.
  const others = f.tickets.filter((x) => x.id !== t.id && OPEN_WORK.includes(x.status));
  const reachesOnlyThis = (name: string) => mentionNames(t).includes(name.toLowerCase()) && !others.some((x) => mentionNames(x).includes(name.toLowerCase()));
  const mention = [t.assignee ? firstName(t.assignee) : null, t.team.split("_")[0]!].find((n): n is string => !!n && reachesOnlyThis(n)) ?? null;
  return {
    title: `${g} says it is not fixed`,
    body: `${marker} marked it done at ${at}. ${answer}`,
    worker,
    mention,
    question: `${mention ? `@${mention} ` : ""}${g} says ${notFixedMark(t)} at ${at}. Can you look at it again?`,
    ...(said?.original ? { quote: { original: said.original, ...(said.from ? { lang: said.from } : {}) } } : {}),
  };
}

/** One line of history on the checklist: "Marked done 08:51, reopened by the guest 08:51." */
export function reopenHistory(t: Pick<TicketFacts, "lastReopen">, now: Date, tz: string): string {
  const r = t.lastReopen;
  if (!r) return "";
  return `Marked done ${whenShort(r.doneAt, now, tz)}, reopened by ${r.byGuest ? "the guest" : "the team"} ${dayOffset(r.doneAt, now, tz) === dayOffset(r.at, now, tz) ? clock(r.at, tz) : whenShort(r.at, now, tz)}.`;
}

// ---------------------------------------------------------------------------------------------
// After the guest was moved

/** The guest was moved out of the case's apartment: the case is about the apartment now. */
const moved = (f: Pick<CaseFacts, "movedTo" | "guestNowIn">) => !!f.movedTo || !!f.guestNowIn;

/** "6 h", "45 min", "1 h 30 min": how long, as the board says it. */
function shortDuration(ms: number): string {
  const m = Math.max(1, Math.round(Math.abs(ms) / MIN));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** The job is on hold with a time given at or after the hold began (a promise before the hold is not one). */
export const timedHold = (t: Pick<TicketFacts, "status" | "eta" | "etaSetAt" | "blockedAt">) =>
  t.status === "blocked" && !!t.eta && !!t.blockedAt && !!t.etaSetAt && t.etaSetAt.getTime() >= t.blockedAt.getTime();

/**
 * A hold with a stated time, as written: the time, then how it stands with the next guests
 * when they come within a day of it, else when they come, then the reason as the worker wrote it.
 * "On hold until tomorrow 10:00, 6 h before the next guests: “New heat exchanger arrives Saturday.”"
 * "On hold until Sat 10:00, next guests Tue 16:00." No interpretation of the reason.
 */
export function holdLine(f: Pick<CaseFacts, "arrivals" | "timeZone">, t: TicketFacts, now: Date, opts: { nameArrival?: boolean } = {}): string {
  const tz = f.timeZone;
  const arrival = f.arrivals[0]?.checkIn;
  let relation = "";
  if (arrival) {
    const gap = arrival.getTime() - t.eta!.getTime();
    if (Math.abs(gap) <= 86_400_000) relation = gap >= 0 ? `, ${shortDuration(gap)} before the next guests` : `, ${shortDuration(gap)} after the next guests arrive`;
    else if (opts.nameArrival !== false) relation = `, next guests ${whenShort(arrival, now, tz)}`;
  }
  const reason = t.blockReason?.trim() ? `: ${quote(t.blockReason, 120)}` : ".";
  return `On hold until ${whenShort(t.eta!, now, tz)}${relation}${reason}`;
}

/** The row's subject after a move: the apartment and what stands before its next guests. "BER-MIT-101: no hot water, next guests tomorrow 16:00" */
export function apartmentHeadline(f: Pick<CaseFacts, "unitCode" | "title" | "arrivals" | "timeZone">, now: Date): string {
  const arrival = f.arrivals[0]?.checkIn;
  return `${f.unitCode}: ${lowerFirst(f.title)}${arrival ? `, next guests ${whenShort(arrival, now, f.timeZone)}` : ""}`;
}

/**
 * Where the apartment's work stands after a move, in one sentence: the owner's no, waiting for the
 * owner (amount, since when), the part's time against the next guests, another hold, nobody has it,
 * or who has it.
 */
export function apartmentState(f: CaseFacts, t: TicketFacts, now: Date): string {
  const tz = f.timeZone;
  const a = t.ownerApproval;
  // How long, not since when; the owner by name.
  if (a?.status === "pending") return `Waiting for ${t.ownerName ?? "the owner"} to approve ${eur(a.amountEur)}, asked ${ago(new Date(a.requestedAt), now)}.`;
  // The owner by name: "Helga Weber declined €980: “…”".
  if (declinedNow(t)) return `${t.ownerName ?? "The owner"} declined ${eur(a!.amountEur)}${a!.note ? `: ${quote(a!.note, 120)}` : "."}`;
  // The headline names the next guests already.
  if (timedHold(t)) return holdLine(f, t, now, { nameArrival: false });
  if (t.status === "blocked") return t.blockReason ? `On hold: ${lowerFirst(endSentence(t.blockReason))}` : "On hold.";
  if (t.status === "todo" && !t.assignee) return "Nobody has taken it yet.";
  return `${workerOf(t)} has it.`;
}

/** Beside a step on hold with a time: "until tomorrow 10:00". */
export const holdNote = (t: TicketFacts, now: Date, tz: string) => `until ${whenShort(t.eta!, now, tz)}`;

/**
 * A guest lives with a timed hold: what they live with and until when, for guest
 * communication. "Mei has no hot water tonight. On hold until tomorrow 10:00: “New heat exchanger arrives Saturday.”"
 */
export function guestLivesWithHold(f: CaseFacts, t: TicketFacts, name: string, now: Date): string {
  return `${guestProblem({ ...f, guest: { name, checkOut: f.guest?.checkOut ?? now } }, now)}. ${holdLine(f, t, now)}`;
}

/** " (translated from German)" when a guest's quote is the English of their words. */
export function translatedFrom(q: { original?: string; from?: string }): string {
  return q.original ? ` (translated${q.from ? ` from ${languageNameOf(q.from)}` : ""})` : "";
}

/** Who decides for a guest who lives with a hold (`guestDeciderOf`): a first name, or "guest communication" when the team does. */
function deciderName(need: NeedsYou): string {
  const d = need.decider;
  return d?.kind === "person" ? firstName(d.name) : "guest communication";
}

/**
 * The repair is expected after the check before the next guests: "“Fix hot water” is expected
 * tomorrow at 15:00, after the check before the next guests (tomorrow 14:00). They arrive tomorrow at 16:00."
 */
export function repairAfterCheckLine(f: CaseFacts, need: NeedsYou, now: Date): string {
  const tz = f.timeZone;
  const r = need.repair;
  const check = need.ticket;
  const arrival = f.arrivals[0]?.checkIn;
  if (!r?.eta || !check?.dueAt) return "The repair is expected after the check before the next guests.";
  return `“${r.title}” is expected ${when(r.eta, now, tz)}, after the check before the next guests (${whenShort(check.dueAt, now, tz)}).${arrival ? ` They arrive ${when(arrival, now, tz)}.` : ""}`;
}

/** A lead's line when the colleague who decides for the guest has not for too long: "Lena has not decided for 20 min." */
export function notDecidedLine(name: string, since: Date, now: Date): string {
  return `${name} has not decided for ${waitLength(now.getTime() - since.getTime())}.`;
}

export const withdrawnTitle = (guest: string) => `Close the case: ${guest} no longer needs this`;
export const withdrawnBody = (guest: string, words: string) => `${guest} wrote “${words.length > 120 ? `${words.slice(0, 119)}…` : words}”. Closing sends ${guest} nothing.`;
