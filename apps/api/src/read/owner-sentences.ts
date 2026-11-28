import type * as C from "@stayfix/contracts";
import { approvalOf } from "../domain/decisions.js";
import { OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import { applianceName } from "../documents/record.js";
import { clockTime } from "../domain/time.js";
import type { Ticket } from "../entities/index.js";

/**
 * Every sentence the owner portal says about a job, from facts of the state only:
 * pure functions, fixed templates, never a team's free text. The only words of a person in them are
 * the owner's own (their note on their own decision).
 */

type Ev = C.DomainEvent;
const eur = (n: number) => `€${n.toLocaleString("en-GB")}`;

/** "Thursday at 18:36" in the apartment's zone. */
export const dayAt = (iso: string, timeZone: string) => `${weekday(iso, timeZone)} at ${clockTime(new Date(iso), timeZone)}`;
/** "Friday" in the apartment's zone. */
export const weekday = (iso: string, timeZone: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone }).format(new Date(iso));
/** "Sat 28 Nov" in the apartment's zone. */
const shortDate = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone }).format(d).replace(",", "");
/** "Sat 28 Nov at 10:00" in the apartment's zone. */
export const dateAt = (d: Date, timeZone: string) => `${shortDate(d, timeZone)} at ${clockTime(d, timeZone)}`;
/** "Fri 27 Nov, 08:37": a moment in a job's history. */
export const when = (iso: string, timeZone: string) => `${shortDate(new Date(iso), timeZone)}, ${clockTime(new Date(iso), timeZone)}`;

const blocks = (events: Ev[]) => events.filter((e): e is Extract<Ev, { type: "ticket.status_changed" }> => e.type === "ticket.status_changed" && e.to === "blocked");

/**
 * Why a job is on hold, said once: the row's word already says "On hold", so the sentence does not
 *. Each owner reads only their own history: another owner's answer is never told.
 * - this owner declined after the hold began: "You declined €640 on Friday."
 * - this owner's own request is open (only on the approval card): "On hold until you decide on €900."
 * - another owner's request or answer holds it: "The cost is not approved yet."
 * - a time set during this hold, still to come: "The team expects to go on Sat 28 Nov at 10:00."
 * - else: "Paused on Friday at 09:18."
 */
export function onHoldOf(t: Pick<Ticket, "status" | "ownerDecision" | "eta">, events: Ev[], viewerId: string, tz: string, now: Date): string | null {
  if (t.status !== "blocked") return null;
  const asked = approvalOf(t);
  const block = blocks(events).at(-1);
  const blockedAt = block ? Date.parse(block.at) : 0;
  const holdsIt = !!asked && (asked.status === "pending" || (asked.status === "declined" && Date.parse(asked.decidedAt ?? "") >= blockedAt));
  if (asked && holdsIt) {
    if (asked.ownerId !== viewerId) return "The cost is not approved yet.";
    if (asked.status === "pending") return `On hold until you decide on ${eur(asked.amountEur)}.`;
    return `You declined ${eur(asked.amountEur)} on ${weekday(asked.decidedAt!, tz)}.`;
  }
  // A time given during this hold (not one from before it, or from an earlier hold) that has not passed.
  const eta = events.filter((e) => e.type === "ticket.eta_set").at(-1);
  if (t.eta && eta && Date.parse(eta.at) >= blockedAt && t.eta.getTime() > now.getTime()) return `The team expects to go on ${dateAt(t.eta, tz)}.`;
  return block ? `Paused on ${dayAt(block.at, tz)}.` : "Paused.";
}

/**
 * What happens after this owner's decision, while the job is open and not on hold: what the
 * system will see happen, nothing more. Approved: "You approved €980. The team goes on with the
 * repair." and, with a time still to come, "They expect to go on Sat 28 Nov at 10:00." Declined:
 * "You declined €640. The team has your note." (without a note, "You declined €640.").
 */
export function outcomeOf(t: Pick<Ticket, "status" | "eta">, a: C.OwnerApproval | null, tz: string, now: Date, opts: { onHold?: boolean } = {}): string | null {
  if (!a || a.status === "pending") return null;
  if (!OPEN_TICKET_STATUSES.includes(t.status) || (t.status === "blocked" && !opts.onHold)) return null;
  if (a.status === "declined") return `You declined ${eur(a.amountEur)}.${a.note?.trim() ? " The team has your note." : ""}`;
  const time = t.eta && t.eta.getTime() > now.getTime() ? ` They expect to go on ${dateAt(t.eta, tz)}.` : "";
  return `You approved ${eur(a.amountEur)}. The team goes on with the repair.${time}`;
}

/** What a team does, in the owner's words (never a team's own name). */
const TRADE: Record<C.TeamKind, string> = { property_management: "repair", cleaning: "cleaning", guest_communication: "guest support", guest_experience: "guest support", central_ops: "calendar", finops: "payments" };

/**
 * Who asks, to an owner: the company that manages the apartment and what the team does, never a
 * person's name: "Arbio repair". The trade is that of the team the
 * person who gave the estimate is on, else the job's own team's.
 */
export function askedByTeamOf(manager: string, actor: C.Actor | null, jobTeam: C.TeamKind, teams: { kind: C.TeamKind; people?: C.TeamPerson[] | null }[]): string {
  const person = actor && (actor.type === "staff") ? actor : null;
  const team = person ? teams.find((x) => (x.people ?? []).some((p) => (person.type === "staff" && p.id === person.staffId) || p.name === person.name)) : undefined;
  return `${manager} ${TRADE[team?.kind ?? jobTeam]}`;
}

/**
 * The warranty in one sentence for the approval card, for this job's claim. Sent: "We have
 * asked Heizungsservice Krüger to pay for this under the warranty. We will tell you what they
 * answer." Before it is sent (a draft no person has OK'd yet), the fact and what is true about it:
 * "The boiler was serviced on 5 November. We are checking whether the warranty covers this.", the
 * date from the appliance's record. Dismissed, or no service on record: nothing.
 */
export function warrantyOf(claim: { status: C.DocumentStatus; body: C.DocumentBody } | null | undefined, appliance: C.Appliance | null, tz = "Europe/Berlin"): string | null {
  if (!claim || claim.status === "dismissed") return null;
  if (claim.status === "sent") return `We have asked ${claim.body.to.name} to pay for this under the warranty. We will tell you what they answer.`;
  if (!appliance?.lastServicedAt) return null;
  const what = applianceName(appliance);
  const on = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: tz }).format(new Date(appliance.lastServicedAt));
  return `The ${what} was serviced on ${on}. We are checking whether the warranty covers this.`;
}

/** Who took a job, by its kind of work: a role, never a name. */
const ROLE: Record<C.TeamKind, string> = { property_management: "A technician", cleaning: "A cleaner", guest_communication: "A colleague", guest_experience: "A colleague", central_ops: "A colleague", finops: "A colleague" };

/**
 * A job's short history in the owner's terms: reported, taken, asked you, you decided (with
 * your note), went on, on hold, done. Only this owner's requests and answers; never a
 * team's text. A line the same as the one before it is said once.
 */
export function historyOf(
  t: Pick<Ticket, "team" | "createdAt">,
  reportedAt: Date | null,
  events: Ev[],
  viewerId: string,
  tz: string,
  mask: (s: string) => string,
): { at: string; when: string; text: string }[] {
  const out: { at: string; when: string; text: string }[] = [];
  const push = (at: string, text: string) => {
    if (out.at(-1)?.text !== text) out.push({ at, when: when(at, tz), text });
  };
  push((reportedAt ?? t.createdAt).toISOString(), reportedAt ? "Reported." : "The job was opened.");
  let asked: number | null = null;
  let taken = false;
  for (const e of events) {
    if (e.type === "decision.requested") {
      asked = e.ownerId === viewerId ? e.amountEur : null;
      if (asked !== null) push(e.at, `We asked you to approve ${eur(asked)}.`);
    } else if (e.type === "decision.decided" && e.ownerId === viewerId && asked !== null) {
      const note = e.note?.trim();
      push(e.at, `You ${e.approved ? "approved" : "declined"} ${eur(asked)}${note ? `: “${mask(note)}”` : "."}`);
      asked = null;
    } else if (e.type === "ticket.status_changed") {
      if (e.to === "blocked") push(e.at, "On hold.");
      else if (e.to === "done") push(e.at, "Done.");
      else if (e.to === "cancelled") push(e.at, "Cancelled.");
      else if (e.from === "blocked") push(e.at, "Work went on.");
      else if ((e.to === "acknowledged" || e.to === "in_progress") && !taken) {
        push(e.at, `${ROLE[t.team]} took the job.`);
        taken = true;
      }
    }
  }
  return out;
}

/**
 * Why an apartment is free tonight when its guests were moved: "The guests were moved while
 * the hot water is repaired." The thing comes from the playbook's own words for it (`repairedThing`),
 * never from a title or free text; without them, or with the repair done, "The guests were moved
 * to another apartment."
 */
export function movedLine(thing: string | null | undefined, repairOpen: boolean): string {
  return repairOpen && thing ? `Free tonight. The guests were moved while ${thing} is repaired.` : "Free tonight. The guests were moved to another apartment.";
}
