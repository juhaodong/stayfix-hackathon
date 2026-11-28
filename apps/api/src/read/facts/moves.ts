/** What a move did to a case: moved out, closed or released by a move, the next arrival. Pure functions of the facts. */
import { getPlaybook } from "@stayfix/playbook";
import {
type DomainEventRow
} from "../../entities/index.js";

/**
 * The console's read models: the board of cases and
 * one case's panel. Queries only. Everything derived (stage, why a case needs the viewer, every
 * sentence) is computed here from facts, by the pure functions below and `case-view/sentences.ts`.
 */

import type { TicketFacts, CaseFacts } from "./types.js";
import { CLOSED, OPEN, NOW_WINDOW_MS, holdForDecision } from "./work.js";
import { someoneLivesWithIt } from "./guest.js";

/** The guest was moved out of the case's apartment: the case is about the apartment now. */
export const movedOut = (f: Pick<CaseFacts, "movedTo" | "guestNowIn">) => !!f.movedTo || !!f.guestNowIn;

/** The next guests' check-in at the place, or null. */
export const nextArrival = (f: Pick<CaseFacts, "arrivals">): Date | null => f.arrivals[0]?.checkIn ?? null;

/** The playbook says its problem stays with the apartment: only then does it carry over to whoever lives there next. */
export const problemOfApartment = (f: Pick<CaseFacts, "playbookId">) => getPlaybook(f.playbookId)?.problemOf === "apartment";

/**
 * A hold with a time given at or after the hold began (a time promised before the hold is not one),
 * still to come, and not waiting for the owner:
 * - "lives": somebody lives with the problem, or the job is urgent: it waits for the person with the
 *   job as any hold (and a guest in house is guest communication's to decide, guestDecisionOf);
 * - "too_close": nobody lives with it, but the stated time is within NOW_WINDOW_MS of the next
 *   arrival (or after it): it is the team's and the lead's to chase;
 * - "waits": nobody lives with it and the time is well before the next arrival (or there is none):
 *   it waits for nobody until that time passes.
 * Compared: the stated time (the job's eta) with the next guests' check-in.
 */
export function holdWithTime(f: CaseFacts, t: TicketFacts, now: Date): "lives" | "waits" | "too_close" | null {
  if (t.status !== "blocked" || !t.eta || t.eta <= now || holdForDecision(t)) return null;
  // Only a time given during this hold: going on hold does not clear an earlier promise.
  if (!t.blockedAt || !t.etaSetAt || t.etaSetAt.getTime() < t.blockedAt.getTime()) return null;
  if (t.urgent || someoneLivesWithIt(f, now)) return "lives";
  const arrival = nextArrival(f);
  return arrival && arrival.getTime() - t.eta.getTime() < NOW_WINDOW_MS ? "too_close" : "waits";
}

/**
 * The repair is expected after the check before the next guests: the check cannot follow it
 * (it is never due past the arrival minus its buffer), so the next guests may come to a check that
 * was done before the repair. The repair is the job the guest waits or waited for (released by a
 * move: `releasedByMove`), open, not on hold (a hold has its own rules), with a time after the check.
 */
export function repairAfterCheck(f: CaseFacts, now: Date): { check: TicketFacts; repair: TicketFacts; arrival: Date } | null {
  const arrival = nextArrival(f);
  const playbook = getPlaybook(f.playbookId);
  if (!arrival || !playbook) return null;
  const isCheck = (t: TicketFacts) => playbook.tickets.find((x) => x.id === t.playbookStep)?.dueBeforeNextArrivalMinutes !== undefined;
  const repair = f.tickets.find((t) => OPEN(t) && t.status !== "blocked" && !!t.eta && t.eta > now && !isCheck(t) && (t.guestFacing || t.id === f.releasedByMove));
  const check = f.tickets.find((t) => OPEN(t) && isCheck(t) && !!t.dueAt && t !== repair);
  if (!repair || !check || repair.eta!.getTime() <= check.dueAt!.getTime()) return null;
  return { check, repair, arrival };
}

/**
 * The move that closed the case, if its closing was one: the guest was relocated after the last
 * reopening, and the case was closed by that same command (moments later). A move followed by a
 * reopening and a later confirmation is not.
 */
export function closedByMove<E extends Pick<DomainEventRow, "at" | "payload">>(caseEvents: E[], closed: boolean): E | null {
  if (!closed) return null;
  const sorted = [...caseEvents].sort((a, b) => a.at.getTime() - b.at.getTime());
  const isClose = (e: E) => e.payload.type === "case.status_changed" && CLOSED.includes(e.payload.to);
  const isReopen = (e: E) => e.payload.type === "case.status_changed" && CLOSED.includes(e.payload.from) && !CLOSED.includes(e.payload.to);
  const closing = sorted.filter(isClose).at(-1);
  const reopened = sorted.filter(isReopen).at(-1);
  const move = sorted.filter((e) => e.payload.type === "reservation.relocated").at(-1);
  if (!closing || !move) return null;
  if (reopened && reopened.at > move.at) return null;
  const gap = closing.at.getTime() - move.at.getTime();
  return gap >= 0 && gap < 2_000 ? move : null;
}

/**
 * The job the move released: the case's ticket that got the move's note ("Guest moved to …") in the
 * moments after the last move, the oldest if several.
 */
export function releasedByMove(events: Pick<DomainEventRow, "at" | "ticketId" | "payload">[], tickets: { id: string; createdAt: Date }[]): string | null {
  const created = new Map(tickets.map((t) => [t.id, t.createdAt.getTime()]));
  const move = [...events].filter((e) => e.payload.type === "reservation.relocated").sort((a, b) => a.at.getTime() - b.at.getTime()).at(-1);
  if (!move) return null;
  const hit = events
    .filter((e) => e.payload.type === "ticket.comment" && !!e.ticketId && created.has(e.ticketId) && e.at.getTime() - move.at.getTime() >= 0 && e.at.getTime() - move.at.getTime() < 2_000)
    // Several released in one command share the moment: the oldest ticket, by its age.
    .sort((a, b) => created.get(a.ticketId!)! - created.get(b.ticketId!)!);
  return hit[0]?.ticketId ?? null;
}
