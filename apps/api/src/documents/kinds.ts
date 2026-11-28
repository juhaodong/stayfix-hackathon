import { purposeOf } from "../domain/stays.js";
import { accessStepsOf, resolvedOf } from "../domain/places.js";
import type * as C from "@stayfix/contracts";
import { approvalOf } from "../domain/decisions.js";
import { WHEN_WORK_DONE } from "@stayfix/contracts";
import * as D from "@stayfix/documents";
import { FALLBACK_PLAYBOOK_ID } from "@stayfix/playbook";
import { euroInText, euroWhole, firstName, time } from "@stayfix/documents";
import { HANDOVER_STEP } from "../domain/case-workflow.service.js";
import { scopeUnitIds } from "../domain/tickets.service.js";
import { emergencyFor, fill } from "@stayfix/playbook";
import type { Ticket } from "../entities/index.js";
import type { DocumentRow } from "./document.entity.js";
import {
  applianceName,
  applianceOf,
  approvalTicket,
  arrivalsFor,
  cancelledAfterClose,
  closing,
  emptyUntil,
  stayingIn,
  estimateWords,
  firstOn,
  fixedAt,
  guestConfirmed,
  hadWork,
  inHouseInBuilding,
  isOpen,
  mainTicket,
  moments,
  nameOf,
  photosOf,
  placeOf,
  problemName,
  problemNameForGuest,
  caseTitle,
  problemOf,
  repairTicket,
  teamName,
  workDone,
  workGoesOn,
  workOf,
  workOver,
  type CaseRecord,
  type StayRecord,
} from "./record.js";

/**
 * The twelve kinds: when the rules write each one and in which status, and how its facts are taken from the record. The words are the
 * templates' (@stayfix/documents); this file only gathers facts and says the list line.
 *
 * Privacy: a paper for anyone outside the team (owner, supplier, insurer, guests) names the problem
 * by the playbook (`problemName`), never by the case summary; what a job is comes from the playbook's
 * ticket template or the title a person gave the ticket (`workOf`), never from a description, a
 * comment, a note or the chat. Its story names roles, never people; papers for a guest name a
 * colleague by first name. Only the repair order and the case file, which stay with the team, quote
 * the case as the team wrote it. A waiting paper for someone outside the team also warns in its line
 * when it mentions a guest by name or their contact details (DocumentsService).
 */

/** Where a document stands, as the template and the list line need it. */
export interface DocState {
  status: C.DocumentStatus;
  /** When it was first written: the paper's "now", so writing it again gives the same paper. */
  writtenAt: Date;
  sentAt: Date | null;
  signedAt: Date | null;
  decidedBy: C.Actor | null;
  decidedAt: Date | null;
  remindedAt: Date | null;
  createdBy: C.Actor;
  /** CA-1, CA-2 … */
  serial: number;
  /** A compensation's amount, set by the person who sends it. */
  amountCents: number | null;
  /** A building notice: how many apartments it reached. */
  delivered: number | null;
  /** A refund above the limit: the person who asked a lead, the leads it waits for, the lead who decided, a decline's note. */
  askedBy?: C.Actor | null;
  waitingFor?: { id: string; name: string }[] | null;
  leadBy?: C.Actor | null;
  leadNote?: string | null;
  /** A paper for the guest that could not be posted in their chat (how many times it failed). */
  undelivered?: number | null;
}

export interface Rendered {
  title: string;
  line: string;
  body: C.DocumentBody;
}

/** What the rules want a document to be now. */
export interface RuleOutcome {
  /**
   * What the document is about (a ticket, an owner's approval request, the case). A final document is
   * never rewritten; when the rules want one about something new, they write the next (CA-2).
   */
  ref: string;
  /** "dismissed": withdraw a live document by the system (its work is gone). Never creates one. */
  status: C.DocumentStatus;
  sentAt?: Date | null;
  signedAt?: Date | null;
  /** The list line for a document the system withdraws. */
  dismissLine?: string;
}

/** The other documents of the case, as the rules see them while writing. */
export type Siblings = ReadonlyMap<C.DocumentKind, { status: C.DocumentStatus; title: string; serial?: number; ref?: string }>;

interface CaseKind {
  needs: "case";
  audience: C.DocumentAudience;
  rule?: (rec: CaseRecord, now: Date, docs: Siblings) => RuleOutcome | null;
  render: (rec: CaseRecord, s: DocState, docs: Siblings) => Rendered;
  /** Why it would carry a placeholder if it went now (no supplier, no insurer), or null. */
  blocker?: (rec: CaseRecord, s: DocState) => string | null;
  /** Why it no longer applies (its work was cancelled or is over), or null. Checked before a person sends it. */
  stillApplies?: (rec: CaseRecord, docs: Siblings) => string | null;
  /** A person may send it from draft too (a compensation with its amount, the incident report). */
  sendsFromDraft?: boolean;
  /**
   * Its list line follows the record after it is final (who has the job now; whether a claim still
   * covers the cost). Every other final paper keeps the line it had when it was sent or filed.
   */
  lineFollowsRecord?: boolean;
}
interface StayKind {
  needs: "stay";
  audience: C.DocumentAudience;
  render: (rec: StayRecord, s: DocState) => Rendered;
}
export type KindSpec = CaseKind | StayKind;

/** A fact the paper needs is not in the record (a stay confirmation on a case without a guest). */
export class MissingFact extends Error {}

/** Kinds a person or the guest can ask for; the rules never write these by themselves (insurance: also by rule). */
export const REQUESTABLE: C.DocumentKind[] = ["stay_confirmation", "landlord_confirmation", "compensation", "insurance_notice"];

const iso = (d: Date) => d.toISOString();
const hh = (rec: StayRecord, d: Date | string) => time(typeof d === "string" ? d : iso(d), rec.tz);

const paper = (rec: CaseRecord, s: DocState) => ({ issuer: rec.manager.name, caseNumber: rec.number, timeZone: rec.tz, now: iso(s.writtenAt), serial: s.serial });

const sentLine = (rec: StayRecord, to: string, s: DocState) => (s.sentAt ? `Sent to ${to} at ${hh(rec, s.sentAt)}.` : `Sent to ${to}.`);

/** Who sent an outward paper, for its footer: the manager, never a colleague by name. */
const sender = (rec: StayRecord, s: DocState) => (s.status === "sent" ? rec.manager.name : null);

/** A colleague on a paper for a guest: by first name, as in the chat. */
const colleague = (name: string | null | undefined) => (name ? firstName(name) : null);

function need<T>(x: T | null | undefined, what: string): T {
  if (x === null || x === undefined) throw new MissingFact(`This case has no ${what}`);
  return x;
}

const ACTIVE = (t: Ticket) => t.status !== "cancelled";

const repairOrder: CaseKind = {
  needs: "case",
  audience: "team",
  lineFollowsRecord: true,
  rule: (rec) => {
    const t = repairTicket(rec) ?? rec.tickets.filter((x) => x.team !== "guest_communication").at(-1);
    if (!t) return null;
    if (t.status === "cancelled") return { ref: t.id, status: "dismissed", dismissLine: "The work was cancelled." };
    // Sent once someone has the work, or did it.
    const taken =
      firstOn(rec, t.id, "ticket.assigned", (e) => !!e.assignee) ?? firstOn(rec, t.id, "ticket.status_changed", (e) => e.to === "acknowledged" || e.to === "in_progress" || e.to === "done");
    if (!taken && !t.assignee) return { ref: t.id, status: "draft" };
    return { ref: t.id, status: "sent", sentAt: taken ? new Date(taken.at) : t.updatedAt };
  },
  render: (rec, s) => {
    const t = need(repairTicket(rec), "repair ticket");
    const team = teamName(rec, t);
    const a = applianceOf(rec);
    return {
      title: "Repair order",
      // The list reads as a story: who repairs.
      line: repairLine(rec, t, team),
      body: D.repairOrder({
        ...paper(rec, s),
        sentAt: s.status === "draft" || !s.sentAt ? null : iso(s.sentAt),
        team,
        acceptedBy: t.assignee?.name ?? null,
        problemTitle: rec.c.summary,
        place: placeOf(rec, t),
        problem: problemOf(t),
        appliance: a?.model
          ? { model: a.model, location: a.location ? D.lowerFirst(a.location.replace(/\.$/, "")) : null, lastServicedAt: a.lastServicedAt ?? null, servicedBy: a.servicedBy ?? null }
          : null,
        fixBy: t.dueAt && isOpen(t) ? iso(t.dueAt) : null,
        // Whoever stays there at the time of writing, by the clock: after a move, the next guests.
        guest: (() => {
          const here = stayingIn(rec, s.writtenAt);
          return here ? { name: here.guest.fullName, guests: here.guest.composition.numberOfGuests } : null;
        })(),
        access: accessStepsOf(resolvedOf(rec.unit)).map((x) => `${x.title}: ${x.text}`).join(" "),
        approvalLimitEur: rec.owner.approvalLimitEur,
        emergencyRule: rec.owner.emergencyRule ?? null,
        whenDone: null,
      }),
    };
  },
};

/** Who repairs, as the ticket's state says it: given to someone who has not accepted is not settled. */
function repairLine(rec: CaseRecord, t: Ticket, team: string): string {
  const accepted =
    t.status === "acknowledged" || t.status === "in_progress" || t.status === "done" || !!firstOn(rec, t.id, "ticket.status_changed", (e) => e.to === "acknowledged" || e.to === "in_progress");
  const who = t.assignee ? (accepted ? ` (${t.assignee.name})` : ` (${t.assignee.name}, not accepted yet)`) : "";
  switch (t.status) {
    case "done":
      return `${team} did the job${who}.`;
    case "in_progress":
      return `${team} is working on it${who}.`;
    case "blocked":
      return `${team} has the job${who}; it is on hold.`;
    case "acknowledged":
      return `${team} has the job${who}.`;
    default:
      return t.assignee ? `${team} has the job${who}.` : `${team} has the job. Nobody has taken it yet.`;
  }
}

/** The approval request the cost approval and the supplier order are about, with the owner who was asked. */
export function approval(rec: CaseRecord) {
  const t = approvalTicket(rec);
  const a = approvalOf(t);
  if (!t || !a) return null;
  const owner = rec.owners.find((o) => o.id === a.ownerId) ?? rec.owner;
  return { t, a, owner, ref: `${t.id}@${a.requestedAt}` };
}

const costApproval: CaseKind = {
  needs: "case",
  audience: "owner",
  lineFollowsRecord: true,
  // The paper form of the approval request the owner portal already shows the owner: it mirrors it.
  rule: (rec) => {
    const x = approval(rec);
    if (!x) return null;
    const { a, ref } = x;
    if (a.status === "approved") return { ref, status: "signed", sentAt: new Date(a.requestedAt), signedAt: a.decidedAt ? new Date(a.decidedAt) : null };
    if (a.status === "declined") return { ref, status: "declined", sentAt: new Date(a.requestedAt), signedAt: null };
    if (x.t.status === "cancelled") return { ref, status: "dismissed", dismissLine: "The work was cancelled." };
    return { ref, status: "waiting_signature", sentAt: new Date(a.requestedAt), signedAt: null };
  },
  stillApplies: (rec) => (approval(rec)?.a.status === "pending" && approval(rec)?.t.status !== "cancelled" ? null : "The owner is no longer asked for this cost."),
  render: (rec, s, docs) => {
    const { t, a, owner } = need(approval(rec), "cost approval");
    const arrivals = arrivalsFor(rec, t, s.writtenAt);
    // The limit the request was made against (the owner's terms may have changed since).
    const limitEur = a.limitEur ?? owner.approvalLimitEur; // older requests did not store it
    const covering = claimOn(rec, t, docs);
    const reminded = s.remindedAt ? `, reminded at ${hh(rec, s.remindedAt)}` : "";
    const amount = euroWhole(a.amountEur);
    const line =
      a.status === "approved"
        ? `${owner.name} approved ${amount}${a.decidedAt ? ` at ${hh(rec, a.decidedAt)}` : ""}: the owner pays${covering ? `, unless ${covering} pays for the repair under the warranty` : ""}.`
        : a.status === "declined"
          ? `${owner.name} declined ${amount}${a.decidedAt ? ` at ${hh(rec, a.decidedAt)}` : ""}${a.note ? `: ${a.note}` : "."}`
          : `Asks ${owner.name} to approve ${amount}, above the ${euroWhole(limitEur)} limit. Sent at ${hh(rec, s.sentAt ?? a.requestedAt)}${reminded}, not signed yet.`;
    // Who is affected now comes first: the guests staying where the work is.
    const units = new Set(scopeUnitIds(t.scope));
    const inHouse = new Set(inHouseInBuilding(rec, s.writtenAt).filter((r) => units.has(r.unit.id)).map((r) => r.unit.id)).size;
    const staying = !inHouse ? null : t.scope.kind === "building" ? `Guests are staying in ${D.plural(inHouse, "apartment")} of the building.` : "A guest is staying in the apartment.";
    return {
      title: `Cost approval, ${euroWhole(a.amountEur)}`,
      line,
      body: D.costApproval({
        ...paper(rec, s),
        owner: { name: owner.name, limitEur },
        problemTitle: problemName(rec),
        place: placeOf(rec, t),
        // The estimate's note says what is being bought; the privacy check reads it before it goes.
        reason: estimateWords(rec, a.reason),
        costs: [],
        totalCents: a.amountEur * 100,
        requestedAt: a.requestedAt,
        requestedBy: null, // no colleague's name on a paper for the owner
        checkedBy: null,
        arrivals: { count: arrivals.length, firstAt: arrivals[0]?.checkInAt.toISOString() ?? null },
        staying,
        blocked: t.status === "blocked",
        decision: a.status === "pending" || !a.decidedAt ? null : { approved: a.status === "approved", at: a.decidedAt, note: a.note },
      }),
    };
  },
};

/**
 * Who supplies the work: for a job on the building (the house door, the central heating), the building's
 * management; for an appliance, whoever services it. Null when nobody is on file.
 */
export function supplierOf(rec: CaseRecord, t?: Ticket | null) {
  const aboutBuilding = t?.scope.kind === "building" || rec.c.wholeBuilding;
  const m = rec.building.management;
  if (aboutBuilding && m) return { name: m.name, line: `Building management${m.emergencyLine ? `, emergency line ${m.emergencyLine}` : m.phone ? `, ${m.phone}` : ""}` };
  const app = applianceOf(rec);
  if (app?.servicedBy) return { name: app.servicedBy, line: `Service partner for the ${applianceName(app)}` };
  return null;
}

/**
 * The company a warranty claim for this job asks to pay, while the claim is alive: waiting for an
 * OK or sent. Once a person said it is not needed (or Fixie withdrew it), it covers nothing.
 */
function claimOn(rec: CaseRecord, t: Ticket, docs: Siblings): string | null {
  const claim = recentService(rec);
  if (!claim || claim.t.id !== t.id) return null;
  const paper = docs.get("warranty_claim");
  if (paper && paper.status === "dismissed") return null;
  return claim.a.servicedBy;
}

/** One sentence of a typed note, at most about 80 characters, for a list line. */
function firstSentence(text: string): string {
  const one = (text.split(/(?<=[.!?])\s/)[0] ?? text).trim().replace(/[.!?]$/, "");
  if (one.length <= 80) return one;
  const cut = one.slice(0, 78);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 40 ? cut.lastIndexOf(" ") : 78)}…`;
}

/** What is ordered: the estimate's note ("A new door sensor, with fitting"), else the job's title. */
function orderedWork(rec: CaseRecord, t: Ticket, amountEur: number): string {
  const estimated = [...rec.events].reverse().find((e) => e.type === "ticket.cost_estimated" && e.ticketId === t.id && e.amountEur === amountEur);
  const note = estimated && estimated.type === "ticket.cost_estimated" ? estimated.note?.trim() : null;
  return note ? estimateWords(rec, note) : workOf(rec, t);
}

/**
 * A warranty claim to the company for the same job makes an order to them at the owner's cost
 * untrue: the claim is the paper for that company. Says why, or null.
 */
function claimCovers(rec: CaseRecord, t: Ticket, docs: Siblings): string | null {
  const company = claimOn(rec, t, docs);
  const supplier = supplierOf(rec, t);
  if (!company || !supplier || supplier.name !== company) return null;
  return `The warranty claim asks ${company} to pay for the repair: no order at the owner's cost.`;
}

const supplierOrder: CaseKind = {
  needs: "case",
  audience: "supplier",
  // Written only when a supplier is on file for the work; it waits for a person once the owner signed.
  rule: (rec, _now, docs) => {
    const x = approval(rec);
    if (!x) return null;
    const { a, ref } = x;
    if (a.status === "declined") return { ref, status: "dismissed", dismissLine: "The owner declined the cost approval." };
    if (x.t.status === "cancelled") return { ref, status: "dismissed", dismissLine: "The work was cancelled." };
    if (!supplierOf(rec, x.t)) return { ref, status: "dismissed", dismissLine: "No supplier is on file for this work." };
    const covered = claimCovers(rec, x.t, docs);
    if (covered) return { ref, status: "dismissed", dismissLine: covered };
    return a.status === "approved" ? { ref, status: "needs_ok", sentAt: null } : { ref, status: "draft", sentAt: null };
  },
  stillApplies: (rec, docs) => {
    const x = approval(rec);
    if (!x || x.a.status !== "approved" || x.t.status === "cancelled") return "The owner has not signed for this order, or the work was cancelled.";
    if (!supplierOf(rec, x.t)) return "No supplier is on file for this work.";
    return claimCovers(rec, x.t, docs);
  },
  render: (rec, s, docs) => {
    const { t, a, owner, ref } = need(approval(rec), "cost approval");
    const supplier = supplierOf(rec, t);
    // The approval this order follows, by its own number (CA-2 after a second estimate).
    const ca = docs.get("cost_approval");
    const approvalNumber = `CA-${ca && ca.ref === ref && ca.serial ? ca.serial : s.serial}`;
    const signed = a.status === "approved" && a.decidedAt ? a.decidedAt : null;
    const work = orderedWork(rec, t, a.amountEur);
    // Who repairs and who pays, in one sentence (the note cut to its first sentence; the paper has it all).
    const who = supplier?.name ?? "The supplier";
    const what = `${who} does the work (${firstSentence(work)}) for ${euroWhole(a.amountEur)}`;
    const line =
      s.status === "sent"
        ? `${what}, paid by the owner. Sent at ${hh(rec, s.sentAt ?? new Date())}.`
        : s.status === "needs_ok"
          ? `${what}, paid by the owner. ${owner.name} signed: ready to send.`
          : `If ${owner.name} signs, ${what}, paid by the owner.`;
    return {
      title: "Order to the supplier",
      line,
      body: D.supplierOrder({
        ...paper(rec, s),
        supplier,
        problemTitle: problemName(rec),
        place: placeOf(rec, t),
        work,
        when: t.eta ? iso(t.eta) : null,
        onSite: null,
        costs: [],
        maxCents: a.amountEur * 100,
        signedAt: signed,
        sentAt: s.status === "sent" && s.sentAt ? iso(s.sentAt) : null,
        approvalNumber,
      }),
    };
  },
};

/** The appliance was serviced within six months before the repair ticket opened. */
/** The repair a warranty claim is about: the job the guest waits for, else the first team job (any status). */
function claimTicket(rec: CaseRecord): Ticket | null {
  // The job the guest waits or waited for (the newest guest-facing one, cancelled too: a claim for a
  // cancelled repair is withdrawn), else the first piece of on-site work.
  const work = rec.tickets.filter((t) => t.team !== "guest_communication" && t.playbookStep !== HANDOVER_STEP);
  return [...work].filter((t) => t.guestFacing).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? work[0] ?? null;
}

/** The appliance was serviced within six months before the repair ticket opened, and the repair is not cancelled. */
function recentService(rec: CaseRecord) {
  const t = claimTicket(rec);
  const a = applianceOf(rec);
  if (!t || t.status === "cancelled" || !a?.lastServicedAt || !a.servicedBy) return null;
  const since = t.createdAt.getTime() - Date.parse(a.lastServicedAt);
  return since >= 0 && since <= 183 * 86_400_000 ? { t, a: a as C.Appliance & { lastServicedAt: string; servicedBy: string } } : null;
}


/** What a warranty claim asks for, in cents, as the record is now: kept when it is sent. */
export function claimAmountCents(rec: CaseRecord): number | null {
  const t = claimTicket(rec);
  return t?.costEstimateEur !== null && t?.costEstimateEur !== undefined ? t.costEstimateEur * 100 : null;
}

/**
 * The claim's list line. Once sent it keeps the amount it was sent for; when the repair's estimate
 * changed since, it says both (text only): "Sent for €980. The estimate is now €850."
 */
function claimLine(rec: CaseRecord, s: DocState, servicedBy: string, name: string, servicedAt: string, costEur: number | null): string {
  const serviced = `they serviced the ${name} on ${D.dayMonth(servicedAt, rec.tz)}.`;
  if (s.status !== "sent") return `Asks ${servicedBy} to pay for the repair${costEur ? ` (${euroWhole(costEur)})` : ""}: ${serviced}`;
  const sentEur = s.amountCents !== null ? s.amountCents / 100 : null;
  const sentAt = s.sentAt ? ` at ${hh(rec, s.sentAt)}` : "";
  if (sentEur !== null && costEur !== null && sentEur !== costEur) return `Asks ${servicedBy} to pay for the repair: ${serviced} Sent for ${euroWhole(sentEur)}. The estimate is now ${euroWhole(costEur)}.`;
  return `Asks ${servicedBy} to pay for the repair${sentEur ? ` (${euroWhole(sentEur)})` : ""}: ${serviced} Sent${sentAt}.`;
}

const warrantyClaim: CaseKind = {
  needs: "case",
  audience: "supplier",
  // Once sent, its line follows the repair's estimate: an amount changed since is said.
  lineFollowsRecord: true,
  // It belongs to the repair it is about: that repair cancelled, it is withdrawn (other work does not keep it).
  rule: (rec) => {
    const t = claimTicket(rec);
    if (!t) return null;
    if (t.status === "cancelled") return { ref: t.id, status: "dismissed", dismissLine: "The repair was cancelled." };
    return recentService(rec) ? { ref: t.id, status: "needs_ok" } : null;
  },
  stillApplies: (rec) => (recentService(rec) ? null : "The repair it is about was cancelled."),
  render: (rec, s) => {
    const { t, a } = need(recentService(rec), "recent service");
    const name = applianceName(a);
    return {
      title: `Warranty claim to ${a.servicedBy}`,
      line: claimLine(rec, s, a.servicedBy, name, a.lastServicedAt, t.costEstimateEur ?? null),
      body: D.warrantyClaim({
        ...paper(rec, s),
        servicedBy: a.servicedBy,
        servicedAt: a.lastServicedAt,
        appliance: { name, model: a.model ?? name },
        place: placeOf(rec, t),
        reportedAt: iso(rec.c.createdAt),
        problem: problemName(rec),
        timeline: moments(rec),
        costs: [],
        totalCents: t.costEstimateEur !== null && t.costEstimateEur !== undefined ? t.costEstimateEur * 100 : null,
        photos: photosOf(rec),
        sentBy: sender(rec, s),
      }),
    };
  },
};

/** The first live ticket whose playbook template asks for an insurance notice. */
function insuredTicket(rec: CaseRecord) {
  for (const t of rec.tickets) {
    const notice = rec.playbook.tickets.find((x) => x.id === t.playbookStep)?.insuranceNotice;
    if (notice) return { t, notice };
  }
  return null;
}

/** Work a notice can be about: a team's job, not only "the guest asked for a person". */
const realWork = (rec: CaseRecord) => rec.tickets.find((t) => ACTIVE(t) && t.team !== "guest_communication" && t.playbookStep !== HANDOVER_STEP) ?? null;

const insurerOf = (rec: StayRecord) => (rec.owner.insurer && rec.owner.policyNumber ? { name: rec.owner.insurer, policyNumber: rec.owner.policyNumber } : null);

const insuranceNotice: CaseKind = {
  needs: "case",
  audience: "insurer",
  // It belongs to the job whose template asks for it: that job cancelled, it is withdrawn.
  rule: (rec) => {
    const hit = insuredTicket(rec);
    if (!hit) return null;
    return hit.t.status === "cancelled" ? { ref: hit.t.id, status: "dismissed", dismissLine: "The work was cancelled." } : { ref: hit.t.id, status: "needs_ok" };
  },
  blocker: (rec) =>
    !rec.owner.insurer ? `The insurer of ${rec.unit.idReference} is not on file. Add it to the owner's terms first.` : !rec.owner.policyNumber ? `The policy number for ${rec.unit.idReference} is not on file. Add it to the owner's terms first.` : null,
  stillApplies: (rec) => {
    const hit = insuredTicket(rec);
    if (hit) return hit.t.status === "cancelled" ? "The work it is about was cancelled." : null;
    return realWork(rec) ? null : "There is no work on this case a notice could be about.";
  },
  render: (rec, s) => {
    const found = insuredTicket(rec);
    const hit = found && found.t.status !== "cancelled" ? found : null;
    const t = hit?.t ?? need(realWork(rec), "work a notice could be about (only the guest asking for a person)");
    // Said only when a person asked for it.
    const asker = s.createdBy.type === "staff" ? s.createdBy.name : null;
    return {
      title: "Notice to the insurer",
      line:
        s.status === "needs_ok"
          ? `${hit ? `The playbook asks for a notice ${hit.notice.why}.` : `${asker ? `${asker} asked for it` : "Asked for"} at ${hh(rec, s.writtenAt)}.`}${insurerOf(rec) ? "" : " The insurer is not on file yet."}`
          : sentLine(rec, rec.owner.insurer ?? "the insurer", s),
      body: D.insuranceNotice({
        ...paper(rec, s),
        title: hit?.notice.title ?? null,
        why: hit?.notice.why ?? null,
        requestedBy: !hit && asker ? "a colleague" : null, // the list line names them; the insurer does not need to
        problemTitle: problemName(rec),
        place: placeOf(rec, t),
        foundAt: iso(rec.c.createdAt),
        foundHow: null,
        foundBy: rec.reservation ? "guest" : "team",
        // What happened, from the playbook: never the ticket's description or a note.
        cause: hit ? `${problemName(rec)}. The playbook asks for a notice ${hit.notice.why}` : problemName(rec),
        damage: null,
        doneSoFar: t.eta ? `Repair planned for ${D.dayMonth(iso(t.eta), rec.tz)}.` : t.status === "done" ? "Repaired." : null,
        photos: photosOf(rec),
        emptyUntil: emptyUntil(rec, s.writtenAt),
        insurer: insurerOf(rec),
        sentBy: sender(rec, s),
      }),
    };
  },
};

/** The building-wide job a building notice is about (cancelled or done ones too). */
function buildingTicket(rec: CaseRecord) {
  if (rec.playbook.category === "noise") return null; // a neighbour's party is not news for the whole building
  const all = rec.tickets.filter((t) => t.scope.kind === "building");
  return all.find(isOpen) ?? all.at(-1) ?? null;
}
/** The notice still says something true: the job is open and the case is not closed. */
const noticeApplies = (rec: CaseRecord, t: Ticket | null) => !!t && isOpen(t) && !closing(rec) && rec.c.status !== "resolved" && rec.c.status !== "closed";

/** Apartments with a guest in house now: each gets the building notice in its chat. */
export const apartmentsTold = (rec: CaseRecord, at: Date) => new Set(inHouseInBuilding(rec, at).map((r) => r.unit.id)).size;

const buildingNotice: CaseKind = {
  needs: "case",
  audience: "guest",
  // It goes to every guest in the building: a person says it may. It is withdrawn once the job is over.
  rule: (rec) => {
    const t = buildingTicket(rec);
    if (!t) return null;
    // A danger's notice (a water leak) only when other apartments in the building have guests in house.
    if (rec.playbook.danger?.buildingNotice && !inHouseInBuilding(rec, new Date()).some((r) => r.unit.id !== rec.unit.id)) return null;
    // One notice per building and problem: a later case of the same problem points at the first one.
    if (rec.otherNotices.length) return { ref: t.id, status: "dismissed", dismissLine: "Another case's notice to the building covers it." };
    if (noticeApplies(rec, t)) return { ref: t.id, status: "needs_ok" };
    const why = t.status === "cancelled" ? "The work was cancelled." : t.status === "done" ? "The work is done." : "The case is closed.";
    return { ref: t.id, status: "dismissed", dismissLine: why };
  },
  stillApplies: (rec) => (noticeApplies(rec, buildingTicket(rec)) ? null : "The work it is about is over or was cancelled."),
  render: (rec, s) => {
    const t = need(buildingTicket(rec), "building-wide ticket");
    const sent = s.status === "sent" && s.sentAt ? s.sentAt : null;
    const n = sent && s.delivered !== null ? s.delivered : apartmentsTold(rec, sent ?? new Date());
    // A notice to everyone says "in your building", never whose apartment it started in.
    const other = rec.playbook.id === "other";
    // A danger says it in its own words: what happened, what to do, no arrival promise.
    const own = rec.playbook.danger?.buildingNotice;
    // The building's country's number; none guessed: a building without a known country is a data error the seed refuses.
    const numbers = rec.playbook.danger ? emergencyFor(rec.playbook, rec.building) : null;
    return {
      title: "Notice to guests in the building",
      line: sent ? `Sent to the guests of ${D.plural(n, "apartment")} at ${hh(rec, sent)}.` : `Needs an OK before it goes to the guests of ${D.plural(n, "apartment")} in the building.`,
      body: D.buildingNotice({
        ...paper(rec, s),
        problemTitle: other ? "A problem" : problemName(rec),
        title: own ? own.title : other ? "A problem in the building" : undefined,
        ...(own ? { lines: own.lines.filter((l) => numbers || !l.includes("{emergency.fire}")).map((l) => fill(l, { emergency: { fire: numbers?.fire } })) } : {}),
        address: rec.building.address,
        apartmentsTold: n,
        since: iso(rec.c.createdAt),
        sentAt: sent ? iso(sent) : null,
        expectedBack: t.eta ? iso(t.eta) : null,
      }),
    };
  },
};

function relocation(rec: CaseRecord) {
  const e = [...rec.events].reverse().find((x): x is Extract<C.DomainEvent, { type: "reservation.relocated" }> => x.type === "reservation.relocated");
  return e && rec.movedTo && rec.reservation ? { e, to: rec.movedTo, r: rec.reservation } : null;
}

const apartmentChange: CaseKind = {
  needs: "case",
  audience: "guest",
  // The move itself posts the new address in the chat; this paper is a draft a person may send the guest.
  sendsFromDraft: true,
  rule: (rec) => {
    const m = relocation(rec);
    return m ? { ref: m.e.id, status: "draft", sentAt: null, signedAt: null } : null;
  },
  render: (rec, s) => {
    const { e, to, r } = need(relocation(rec), "move");
    return {
      title: "Change of apartment",
      line:
        s.status === "sent"
          ? sentLine(rec, firstName(r.guest.fullName), s)
          : `${firstName(r.guest.fullName)} moved to ${to.idReference} at ${hh(rec, e.at)}. Same dates, same price. Send it to ${firstName(r.guest.fullName)} when you want.`,
      body: D.apartmentChange({
        ...paper(rec, s),
        guest: { name: r.guest.fullName, bookingCode: r.externalId, guests: r.guest.composition.numberOfGuests },
        fromUnitCode: rec.unit.idReference,
        to: { unitCode: to.idReference, address: to.building.address, floor: to.floor ?? 0, bedrooms: to.bedrooms },
        sameBuilding: to.building.id === rec.building.id,
        reason: rec.playbook.id !== "other" ? `${problemNameForGuest(rec)} in your apartment` : "A problem in your apartment",
        checkIn: iso(r.checkInAt),
        checkOut: iso(r.checkOutAt),
        movedAt: e.at,
        movedBy: e.actor.type === "staff" ? colleague(e.actor.name) : null,
        acceptedAt: null,
      }),
    };
  },
};

/** The manager (Arbio or a partner) issues the report; it goes to the apartment's owner. */
function reportTo(rec: CaseRecord) {
  return { name: rec.owner.name, line: `Owner, ${D.placeName(placeOf(rec, mainTicket(rec)))}`, isOwner: true, ownerId: rec.owner.id };
}

/**
 * What the work cost this report's owner, summed over every job that was done: with their OK, or
 * within their limit on their own apartment. What they declined is said as declined; another
 * owner's approval is not their cost and is left out.
 */
function costOf(rec: CaseRecord, ownerId: string, isOwner: boolean): D.IncidentReportFacts["cost"] {
  const you = isOwner ? "you" : "the owner";
  const owner = rec.owners.find((o) => o.id === ownerId) ?? rec.owner;
  const lines: { label: string; cents: number }[] = [];
  let declinedCents = 0;
  for (const t of rec.tickets) {
    const a = approvalOf(t);
    if (a && a.ownerId === ownerId && a.status === "declined") declinedCents += a.amountEur * 100;
    if (t.status !== "done") continue;
    if (a) {
      if (a.ownerId === ownerId && a.status === "approved") lines.push({ label: `${workOf(rec, t)}, approved by ${you}`, cents: a.amountEur * 100 });
      continue;
    }
    const est = t.costEstimateEur;
    if (est !== null && est !== undefined && est <= owner.approvalLimitEur && scopeUnitIds(t.scope)[0] === rec.unit.id) {
      lines.push({ label: `${workOf(rec, t)}, within ${isOwner ? "your" : "the owner’s"} ${euroWhole(owner.approvalLimitEur)} limit`, cents: est * 100 });
    }
  }
  return lines.length || declinedCents ? { lines, declinedCents } : null;
}

/** Open follow-up work, said by its playbook title (never a title that could carry the guest's words). */
function followUpsOf(rec: CaseRecord, main: ReturnType<typeof mainTicket>) {
  return rec.tickets
    .filter((t) => t !== main && isOpen(t) && t.team !== "guest_communication")
    .map((t) => {
      const template = rec.playbook.tickets.find((x) => x.id === t.playbookStep);
      return template && !template.title.includes("{case") ? `Still to do: ${D.lowerFirst(t.title)}.` : "Still to do: a follow-up job.";
    });
}

/**
 * What was reported, when the report is named after the job a person added: the case's own
 * title, names and contact details out (`caseTitle`). Never the summary's other sentences or the chat.
 */
function reportedOf(rec: CaseRecord): string | undefined {
  const title = caseTitle(rec);
  return title && title !== problemName(rec) ? title : undefined;
}

const incidentReport: CaseKind = {
  needs: "case",
  audience: "owner",
  // Written when the case closes with its work done, as a draft: a person sends it when they want;
  // open follow-ups are listed as still to do. Closed while nothing is done yet and work is still
  // open (the guest was moved, the repair goes on), it waits for the work.
  sendsFromDraft: true,
  rule: (rec) => {
    if (!hadWork(rec) && !cancelledAfterClose(rec)) return { ref: "case", status: "dismissed", dismissLine: "No work was done in this case." };
    if (!closing(rec)) return { ref: "case", status: "planned" };
    if (workDone(rec)) return { ref: "case", status: "draft" };
    if (workGoesOn(rec)) return { ref: "case", status: "planned" };
    return { ref: "case", status: "dismissed", dismissLine: "The case closed without the work being done." };
  },
  stillApplies: (rec) => (closing(rec) && workDone(rec) ? null : "The case is not closed with its work done."),
  render: (rec, s, docs) => {
    const close = s.status === "planned" ? null : closing(rec);
    const main = repairTicket(rec) ?? mainTicket(rec);
    const to = reportTo(rec);
    const followUps = followUpsOf(rec, main);
    const service = recentService(rec);
    // Only what happened: the claim is mentioned once it was sent.
    if (docs.get("warranty_claim")?.status === "sent" && service) {
      followUps.unshift(`The ${applianceName(service.a)} was serviced ${D.ago(service.a.lastServicedAt, iso(rec.c.createdAt))} before, so we have asked ${service.a.servicedBy} to cover the repair.`);
    }
    return {
      title: "Incident report for the owner",
      line:
        s.status === "planned"
          ? workGoesOn(rec)
            ? `Fixie writes it ${WHEN_WORK_DONE}`
            : "Fixie writes it when the case closes."
          : s.status === "draft" ? `Ready for ${to.name}. Send it when you want.` : sentLine(rec, to.name, s),
      body: D.incidentReport({
        ...paper(rec, s),
        to: { name: to.name, line: to.line, isOwner: to.isOwner },
        problemTitle: problemName(rec),
        // No playbook names the problem: what was reported, from the case's record.
        ...(rec.playbook.id === "other" && rec.reservation && reportedOf(rec) ? { reported: reportedOf(rec) } : {}),
        place: placeOf(rec, main),
        openedAt: iso(rec.c.createdAt),
        closedAt: close?.at ?? null,
        fixedAt: fixedAt(rec),
        // (a draft carries the closing too: it is written once the case closed)
        outcome: rec.movedTo ? { kind: "moved" } : guestConfirmed(close) ? { kind: "guest_confirmed" } : { kind: "closed" },
        timeline: moments(rec),
        cost: costOf(rec, to.ownerId, to.isOwner),
        limitEur: rec.owner.approvalLimitEur,
        followUps,
      }),
    };
  },
};

const caseFile: CaseKind = {
  needs: "case",
  audience: "record",
  // Filed when the case closes, unless its work goes on with nothing done yet (the guest was moved,
  // the repair stays open): then it waits for the work. Follow-ups do not hold it back.
  rule: (rec) => {
    if (!hadWork(rec) && !cancelledAfterClose(rec)) return { ref: "case", status: "dismissed", dismissLine: "No work was done in this case." };
    return workOver(rec) ? { ref: "case", status: "filed" } : { ref: "case", status: "planned" };
  },
  render: (rec, s, docs) => {
    const close = s.status === "planned" ? null : closing(rec);
    // When it was filed: the closing, or after a move the first job done (or the last cancelled), not the move.
    const over = s.status === "planned" ? null : workOver(rec);
    const main = mainTicket(rec);
    const done = main ? [...rec.events].reverse().find((e) => e.type === "ticket.status_changed" && e.ticketId === main.id && e.to === "done") : undefined;
    const confirmed = guestConfirmed(close);
    const r = rec.reservation;
    const lastWord = confirmed && close ? rec.messages.filter((m) => m.role === "guest" && m.audience === "everyone" && m.createdAt.getTime() <= Date.parse(close.at)).at(-1) : undefined;
    const others = [...docs.entries()]
      .filter(([k, d]) => k !== "case_file" && d.status !== "planned" && d.status !== "dismissed")
      .map(([, d]) => (d.status === "needs_ok" || d.status === "draft" ? `${d.title} (not sent)` : d.title));
    return {
      title: "Case file",
      line: over ? `Filed at ${hh(rec, over.at)}. Nothing in it can be changed.` : workGoesOn(rec) ? `Fixie files it ${WHEN_WORK_DONE}` : "The full record with photos, as proof.",
      body: D.caseFile({
        ...paper(rec, s),
        problemTitle: rec.c.summary,
        place: placeOf(rec, main),
        guest: r ? { name: r.guest.fullName, bookingCode: r.externalId } : null,
        closedAt: over?.at ?? null,
        counts: {
          timeline: rec.events.length,
          guestMessages: caseMessages(rec).filter((m) => m.role === "guest").length,
          teamNotes: caseMessages(rec).filter((m) => m.audience !== "everyone").length,
        },
        guestConfirmed: confirmed,
        documents: others,
        photos: photosOf(rec),
        fixedBy: done ? { name: nameOf(done.actor) ?? main?.assignee?.name ?? "The team", at: done.at } : null,
        confirmedByGuest: confirmed && r && close ? { name: r.guest.fullName, at: close.at, quote: lastWord ? clip(lastWord.text) : null } : null,
      }),
    };
  },
};

const clip = (s: string) => (s.length > 120 ? `${s.slice(0, 117).trimEnd()}…` : s);

/** What Fixie suggests a person refunds: a quarter of one night. */
export const SUGGESTED_REFUND_PERCENT = 25;

/**
 * One night's price by the apartment's size. The booking's price is not on file in the mock data, so
 * the suggestion reads the list price of an apartment that size; a person still sets the amount.
 */
export const NIGHT_PRICE_EUR: Record<number, number> = { 1: 120, 2: 180, 3: 240 };
const nightPriceEur = (bedrooms: number) => NIGHT_PRICE_EUR[bedrooms] ?? NIGHT_PRICE_EUR[3]! + (bedrooms - 3) * 60;

/** Fixie's suggestion in whole euros. */
export const suggestedRefundEur = (bedrooms: number) => Math.round((nightPriceEur(bedrooms) * SUGGESTED_REFUND_PERCENT) / 100);

/** "€60 (25 percent of one night)": the suggestion in euros, the basis in brackets. */
export function suggestedRefund(bedrooms: number): string {
  return `${euroWhole(suggestedRefundEur(bedrooms))} (${SUGGESTED_REFUND_PERCENT} percent of one night)`;
}

/** The job that pays a sent refund: one per refund paper, by its number ("CR-2"). */
export const payRefundStep = (serial: number) => `pay_refund:CR-${serial}`;

/**
 * "Lena asks to refund €180. Fixie suggested €45." With refunds already sent for this stay (the limit
 * is the booking's): "€100 already sent for this stay. Lena asks for €100 more. Fixie suggested €45."
 */
export function refundAsk(askedBy: C.Actor | null | undefined, cents: number, suggestedEur: number, sentCents = 0, waitingCents = 0): string {
  const who = askedBy && "name" in askedBy && askedBy.name ? firstName(askedBy.name) : "A colleague";
  // Both what went and what already waits for a lead: the lead sees where the stay stands.
  const stands =
    sentCents > 0 && waitingCents > 0
      ? `${euroInText(sentCents)} already sent and ${euroInText(waitingCents)} waiting for a lead for this stay.`
      : sentCents > 0
        ? `${euroInText(sentCents)} already sent for this stay.`
        : waitingCents > 0
          ? `${euroInText(waitingCents)} already waits for a lead for this stay.`
          : "";
  const ask = stands ? `${stands} ${who} asks for ${euroInText(cents)} more.` : `${who} asks to refund ${euroInText(cents)}.`;
  return `${ask} Fixie suggested ${euroWhole(suggestedEur)}.`;
}

/**
 * What a refund's amount rests on, in one line for the lead: the night's price, the nights
 * affected, and what Fixie's suggestion is. "€240 a night (the list price of a 3-bedroom apartment).
 * 1 night affected, from 27 November. Fixie suggested €60: 25 percent of one night."
 */
/** The apartment's local calendar day of an instant, as a day number (for counting nights). */
const localDay = (ms: number, tz: string) => {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms)).split("-").map(Number);
  return Date.UTC(y!, m! - 1, d!) / 86_400_000;
};

/**
 * The nights a problem lasted: the nights crossed between its start and its end in
 * the apartment's local time. Monday 08:00 to Tuesday 20:00 is 1; a problem fixed the same day is 0.
 */
export function nightsAffected(startMs: number, endMs: number, tz: string): number {
  return Math.max(0, localDay(endMs, tz) - localDay(startMs, tz));
}

export function refundFacts(rec: CaseRecord, now: Date): string {
  const r = rec.reservation;
  // The booking has no price on file: the night is the list price for its size, and the sentence says so.
  const night = `About ${euroWhole(nightPriceEur(rec.unit.bedrooms))} a night by the list price for ${rec.unit.bedrooms} ${rec.unit.bedrooms === 1 ? "bedroom" : "bedrooms"}.`;
  const stayNights = r ? D.nights(iso(r.checkInAt), iso(r.checkOutAt)) : null;
  const stay = stayNights ? `Stay of ${stayNights === 1 ? "1 night" : `${stayNights} nights`}; ` : "";
  const suggested = `Fixie suggested ${euroWhole(suggestedRefundEur(rec.unit.bedrooms))}: ${SUGGESTED_REFUND_PERCENT} percent of one night.`;
  // A refund request of its own has no problem to count nights by: it says when it was asked.
  const work = rec.tickets.some((t) => t.playbookStep !== "guest_asked_for_person" && !t.playbookStep?.startsWith("pay_refund:"));
  if (!work && rec.c.playbookId === FALLBACK_PLAYBOOK_ID) {
    const asked = rec.events.find((e) => e.type === "case.refund_requested")?.at ?? iso(rec.c.createdAt);
    return `${night} ${stay}no repair in this case: the refund was asked on ${D.dayMonth(asked, rec.tz)}. ${suggested}`;
  }
  // Affected: from the report to the fix, the move or now, within the stay.
  const fix = fixedAt(rec);
  const moved = rec.movedAt ? iso(rec.movedAt) : null;
  const endIso = [fix, moved].filter((x): x is string => !!x).sort()[0] ?? iso(now);
  const startMs = Math.max(rec.c.createdAt.getTime(), r ? r.checkInAt.getTime() : 0);
  const endMs = Math.min(Date.parse(endIso), r ? r.checkOutAt.getTime() : Infinity);
  // Still open: tonight counts too (the guest sleeps with it), within the stay.
  const open = !fix && !moved;
  const n = open ? Math.min(nightsAffected(startMs, endMs, rec.tz) + 1, r ? nightsAffected(startMs, r.checkOutAt.getTime(), rec.tz) : Infinity) : nightsAffected(startMs, endMs, rec.tz);
  const nights = n === 0 ? "no night" : n === 1 ? "1 night" : `${n} nights`;
  const until = fix && endIso === fix ? `until the fix on ${D.dayMonth(fix, rec.tz)}` : moved && endIso === moved ? `until the move on ${D.dayMonth(moved, rec.tz)}` : "so far";
  return `${night} ${stay}${nights} affected from ${D.dayMonth(new Date(startMs).toISOString(), rec.tz)} ${until}. ${suggested}`;
}

const compensation: CaseKind = {
  needs: "case",
  audience: "guest",
  sendsFromDraft: true,
  blocker: (_rec, s) => (s.amountCents ? null : "Set the amount before the refund is sent."),
  stillApplies: (rec) => (rec.reservation ? null : "This case has no guest to refund."),
  render: (rec, s) => {
    const r = need(rec.reservation, "guest");
    const fixed = fixedAt(rec);
    const first = firstName(r.guest.fullName);
    const sent = s.status === "sent";
    // A sent refund is a job to pay: the line says whether that job is done, was cancelled, or
    // (a refund sent before there were pay jobs) there is none.
    const pay = rec.tickets.find((t) => t.playbookStep === payRefundStep(s.serial));
    const changed = (to: C.TicketStatus) => (pay ? rec.events.findLast((e) => e.type === "ticket.status_changed" && e.ticketId === pay.id && e.to === to) : undefined);
    const paidAt = pay?.status === "done" ? (changed("done")?.at ?? pay.updatedAt.toISOString()) : null;
    const amount = euroInText(s.amountCents ?? 0);
    const lead = s.leadBy && "name" in s.leadBy ? firstName(s.leadBy.name) : "A lead";
    const at = s.sentAt ? ` at ${hh(rec, s.sentAt)}` : "";
    const cancelledBy = pay?.status === "cancelled" ? changed("cancelled")?.actor : undefined;
    const sentLine = !pay
      ? `Sent: ${amount} to ${first}${at}.`
      : paidAt
        ? `Paid on ${D.dayMonth(paidAt, rec.tz)}: ${amount} to ${first}.`
        : pay.status === "cancelled"
          ? `The job to pay ${first}'s ${amount} was cancelled${cancelledBy && "name" in cancelledBy ? ` by ${firstName(cancelledBy.name)}` : ""}.`
          : `Sent, not paid yet: ${amount} to ${first}${at}.`;
    const others = (rows: DocumentRow[]) => rows.filter((d) => d.serial !== s.serial || d.case?.id !== rec.c.id).reduce((n, d) => n + (d.amountCents ?? 0), 0);
    return {
      title: `Refund for ${first}`,
      line: sent
        ? s.undelivered
          ? `${first} did not get the refund letter.`
          : sentLine
        : s.status === "waiting_lead"
          ? refundAsk(s.askedBy, s.amountCents ?? 0, suggestedRefundEur(rec.unit.bedrooms), others(rec.refundsSent), others(rec.refundsWaiting))
          : s.leadNote
            ? `${lead} declined ${amount}: “${s.leadNote}”${/[.!?]$/.test(s.leadNote) ? "" : "."} Fixie suggests ${suggestedRefund(rec.unit.bedrooms)}. You set the amount.`
            : `Fixie suggests ${suggestedRefund(rec.unit.bedrooms)}. You set the amount.${earlierRefunds(rec, s)}`,
      body: D.compensation({
        ...paper(rec, s),
        guest: { name: r.guest.fullName, bookingCode: r.externalId },
        unitCode: rec.unit.idReference,
        problemTitle: problemNameForGuest(rec),
        statement: rec.playbook.id === FALLBACK_PLAYBOOK_ID ? null : rec.playbook.guestComms.paperStatement,
        from: iso(rec.c.createdAt),
        fixedAt: fixed,
        nightCents: null,
        percent: null,
        amountCents: s.amountCents,
        setBy: s.amountCents ? colleague(nameOf(s.decidedBy)) : null,
        sent,
      }),
    };
  },
};

/** " An earlier refund of €30 was sent on 26 Nov." */
function earlierRefunds(rec: CaseRecord, s: DocState): string {
  const before = rec.refundsSent.filter((d) => d.serial !== s.serial || d.case?.id !== rec.c.id);
  if (!before.length) return "";
  const last = before.at(-1)!;
  const total = before.reduce((n, d) => n + (d.amountCents ?? 0), 0);
  const when = last.sentAt ? ` on ${D.dayMonthShort(iso(last.sentAt), rec.tz)}` : "";
  return before.length === 1 ? ` An earlier refund of ${euroInText(total)} was sent${when}.` : ` ${before.length} earlier refunds, ${euroInText(total)} in all, were sent, the last${when}.`;
}

const askedBy = (a: C.Actor) => (a.type === "staff" ? a.name : "guest");
/** On the paper itself: the guest, or "a colleague" (the list line in the console names them). */
const askedOnPaper = (a: C.Actor) => (askedBy(a) === "guest" ? "guest" : "a colleague");
/** Signed by the person who sent it, by first name (a paper for the guest). */
const signer = (s: DocState) => (s.status === "sent" && s.decidedAt ? { name: colleague(nameOf(s.decidedBy)) ?? "", at: iso(s.decidedAt) } : null);

/** Stay and landlord confirmations read the booking as it is now: after a move, the new apartment and its owner. */
const stayConfirmation: StayKind = {
  needs: "stay",
  audience: "guest",
  render: (rec, s) => {
    const r = need(rec.reservation, "guest booking");
    const first = firstName(r.guest.fullName);
    const who = askedBy(s.createdBy);
    return {
      title: `Stay confirmation for ${first}`,
      line: s.status === "needs_ok" ? `${who === "guest" ? first : who} asked for it at ${hh(rec, s.writtenAt)}. Fixie filled it in from the booking.` : sentLine(rec, first, s),
      body: D.stayConfirmation({
        issuer: rec.manager.name,
        timeZone: rec.tz,
        now: iso(s.writtenAt),
        serial: s.serial,
        guest: { name: r.guest.fullName, guests: r.guest.composition.numberOfGuests },
        bookingCode: r.externalId,
        purpose: purposeOf(r),
        unit: { code: rec.unit.idReference, city: rec.unit.city, address: rec.building.address },
        checkIn: iso(r.checkInAt),
        checkOut: iso(r.checkOutAt),
        channel: r.channelName,
        askedBy: askedOnPaper(s.createdBy),
        signedBy: signer(s),
        earlier: rec.earlier ? { address: rec.earlier.building.address, unitCode: rec.earlier.unit.idReference, until: iso(rec.earlier.until) } : null,
      }),
    };
  },
};

const landlordConfirmation: StayKind = {
  needs: "stay",
  audience: "guest",
  render: (rec, s) => {
    const r = need(rec.reservation, "guest booking");
    const first = firstName(r.guest.fullName);
    const who = askedBy(s.createdBy);
    return {
      title: `Landlord confirmation for ${first}`,
      line: s.status === "needs_ok" ? `${who === "guest" ? first : who} asked for it at ${hh(rec, s.writtenAt)}. Sending it signs it for the owner.` : sentLine(rec, first, s),
      body: D.landlordConfirmation({
        issuer: rec.manager.name,
        timeZone: rec.tz,
        now: iso(s.writtenAt),
        serial: s.serial,
        guest: { name: r.guest.fullName, guests: r.guest.composition.numberOfGuests },
        bookingCode: r.externalId,
        unit: { code: rec.unit.idReference, city: rec.unit.city, address: rec.building.address },
        // Moved in here: on arrival, or on the day of the move.
        checkIn: iso(rec.earlier?.until ?? r.checkInAt),
        ownerName: rec.owner.name,
        managerName: rec.manager.name,
        signedBy: signer(s),
      }),
    };
  },
};

/** In the order the rules write them: the case file lists the others, so it comes last. */
export const KINDS: Record<C.DocumentKind, KindSpec> = {
  repair_order: repairOrder,
  // Before the cost approval and the order: whether a claim is alive decides what they say.
  warranty_claim: warrantyClaim,
  cost_approval: costApproval,
  supplier_order: supplierOrder,
  insurance_notice: insuranceNotice,
  building_notice: buildingNotice,
  apartment_change: apartmentChange,
  compensation,
  stay_confirmation: stayConfirmation,
  landlord_confirmation: landlordConfirmation,
  incident_report: incidentReport,
  case_file: caseFile,
};

/** The messages of this case: after an earlier problem of the conversation, up to its closing. */
function caseMessages(rec: CaseRecord) {
  const close = closing(rec);
  return rec.messages.filter((m) => (!rec.since || m.createdAt > rec.since) && (!close || m.createdAt.getTime() <= Date.parse(close.at)));
}
