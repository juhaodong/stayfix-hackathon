/** The Work tab: the callouts, the lead, the lines, the steps, the next jobs. Pure functions of the facts. */
import type * as C from "@stayfix/contracts";
import { OWNER_REPLY_MS } from "@stayfix/contracts";
import { HANDOVER_STEP } from "../../domain/case-workflow.service.js";
import { refundAskOpenSince, type RefundMark } from "../../domain/refund-ask.js";
import { waitedForOf } from "../../domain/tickets.service.js";
import * as S from "./sentences.js";

/**
 * The console's read models: the board of cases and
 * one case's panel. Queries only. Everything derived (stage, why a case needs the viewer, every
 * sentence) is computed here from facts, by the pure functions below and `case-view/sentences.ts`.
 */

import type { TicketFacts, CaseFacts, Viewer } from "../facts/types.js";
import { CLOSED, OPEN, STAGES, stageOf, isLate, isMine, openWorkOf, mentionsWarranty, mayEstimate, untakenAllOf, approvalOvertaken } from "../facts/work.js";
import { guestInHouse } from "../facts/guest.js";
import { movedOut, holdWithTime } from "../facts/moves.js";
import { NeedsYou, guestDecisionOf, decidesForGuest, needsOf, pendingSuggestions } from "./needs.js";
import { cardOf } from "./card.js";
export * from "../facts/types.js";
export * from "../facts/work.js";
export * from "../facts/guest.js";
export * from "../facts/moves.js";
export * from "../facts/load.js";

/**
 * What a person can do on an open job from its row: take or give it to someone while nobody
 * has it; otherwise set the time and mark it done. Nothing on a job on hold (its callout decides).
 */
export function jobActions(t: Pick<TicketFacts, "status" | "assignee">): C.FixAction[] {
  if (!OPEN(t) || t.status === "blocked") return [];
  if (t.status === "todo" && !t.assignee) return ["assign", "take"];
  return ["set_eta", "mark_fixed"];
}

/** The main job as the console names it, and what "Add a job" needs to know about the guest. */
export function mainAndWaited(f: CaseFacts, main: TicketFacts | undefined, now: Date): Pick<C.PanelCase["fix"], "main" | "guestInHouse" | "guestWaitsFor" | "closeWithoutAnswer"> {
  // The same job the guest's line follows (`waitedForOf`): a done one the guest is asked about counts.
  const waited = f.closedAt ? null : waitedForOf(f.tickets);
  const inHouse = !f.closedAt && guestInHouse(f, now);
  return {
    main: main ? { ticketId: main.id, ticketKey: main.key, title: main.title, guestFacing: main.id === waited?.id } : null,
    guestInHouse: inHouse,
    guestWaitsFor: waited ? { ticketId: waited.id, title: waited.title } : null,
    ...(f.closeWithoutAnswer && !f.closedAt ? { closeWithoutAnswer: true } : {}),
  };
}

/** The five steps of the fix, in stage order. */
export function stepsOf(f: CaseFacts, stage: C.CaseStage, main: TicketFacts | undefined, now: Date, viewer: Viewer = { staffId: null, name: null }): C.FixStep[] {
  // A case with no work job (only a refund) has no repair to step through.
  if (S.refundOnly(f)) return [];
  const closed = CLOSED.includes(f.status);
  const blocked = !closed && main?.status === "blocked";
  const late = !closed && !blocked && !!main && isLate(main, now);
  const kept = STAGES.indexOf(stage);
  // A blocked ticket stops the work: the "in progress" step is the stuck one.
  const current = blocked ? 2 : kept;
  const atOf = (s: C.CaseStage): Date | null => {
    switch (s) {
      case "reported":
        return f.createdAt;
      case "assigned":
        return main?.acceptedAt ?? main?.assignedAt ?? null;
      case "in_progress":
        return main?.startedAt ?? main?.etaSetAt ?? null;
      case "fixed":
        return main?.doneAt ?? null;
      case "confirmed":
        return f.closedAt;
    }
  };
  const actionsOf = (s: C.CaseStage): C.FixAction[] => {
    if (!main || closed || blocked) return [];
    if (s === "reported") return main.assignee ? ["set_eta", "mark_fixed"] : ["assign", "take"];
    if (s === "assigned") return ["set_eta", "mark_fixed"];
    if (s === "in_progress") return ["mark_fixed", "set_eta"];
    return [];
  };
  if (closed && f.movedTo) return movedSteps(f, now, viewer);
  // The time the job was blocked and is past now: said once, on the In progress step, or on the
  // current step when the work went back before it (given back, accepted again).
  const blockStep = closed ? 2 : Math.min(current, 2);
  // A job the guest (or a person) brought back after it was done keeps one line of that round:
  // on the step it stands at now, or on Fixed once it is done again.
  const reopenStep = closed || main?.status === "done" ? 3 : current;
  const withBlocks = (i: number, detail: string | null): string | null => {
    const history = i === blockStep && main && !blocked ? S.blockedHistory(main, now, f.timeZone) : "";
    const reopened = i === reopenStep && main?.lastReopen && main.playbookStep !== HANDOVER_STEP ? S.reopenHistory(main, now, f.timeZone) : "";
    return [detail, history, reopened].filter(Boolean).join(" ") || null;
  };
  return STAGES.map((s, i): C.FixStep => {
    const reached = closed || (blocked ? i <= kept && i < current : i < current);
    const ticket = { ticketId: main?.id ?? null, ticketKey: main?.key ?? null };
    if (reached) return { stage: s, state: "done", label: S.stepLabel(f, s), at: atOf(s)?.toISOString() ?? null, note: null, detail: withBlocks(i, S.stepDetail(f, s, main, false, now)), ...ticket, actions: [] };
    if (i === current) {
      // A hold with a time given during it says "On hold until …", like the header; it is not
      // stuck while it waits for nobody (nobody lives with it, the time is not too close).
      const hold = blocked && !!main ? holdWithTime(f, main, now) : null;
      const state = (blocked && hold !== "waits") || late ? "stuck" : "now";
      return {
        stage: s,
        state,
        label: hold ? "On hold" : blocked ? "Blocked" : S.stepLabel(f, s),
        at: blocked ? (main!.blockedAt?.toISOString() ?? null) : (atOf(s)?.toISOString() ?? null),
        note: hold ? S.holdNote(main!, now, f.timeZone) : S.stepNote(f, s, main, state, blocked, now),
        // The callout says what is needed now; the step adds only what nothing else says.
        detail: withBlocks(i, state === "now" && main && OPEN(main) && isMine(main, viewer) ? S.yoursDetail(f, main, now, s === "in_progress" && !!main.eta) : S.currentStepDetail(f, s, main, state, blocked, now)),
        ...ticket,
        actions: actionsOf(s),
      };
    }
    return { stage: s, state: "todo", label: S.stepLabel(f, s), at: null, note: null, detail: null, ...ticket, actions: [] };
  });
}

/**
 * The fix of a case closed by moving the guest. The move is told where it happened, and the
 * repair it released goes on in its own steps: Reported, Assigned, the move, the repair's state now
 * (in progress, or blocked with its reason), Fixed (with who and when, once done). The repair's steps
 * are worked out as for an open case, with their actions.
 */
export function movedSteps(f: CaseFacts, now: Date, viewer: Viewer): C.FixStep[] {
  const moved = f.movedTo!;
  const released = f.releasedByMove ? f.tickets.find((t) => t.id === f.releasedByMove) : undefined;
  // No live job to follow (the move released nothing, or that job was cancelled): what happened only.
  if (!released || released.status === "cancelled") return movedHistory(f, released, now);
  const main = released;
  const open: CaseFacts = { ...f, status: "in_progress", closedAt: null, closedBy: null, movedTo: null };
  const done = main?.status === "done";
  const work = stepsOf(open, stageOf("in_progress", main), main, now, viewer);
  const ticket = { ticketId: main?.id ?? null, ticketKey: main?.key ?? null };
  const fixed: C.FixStep = done
    ? { stage: "fixed", state: "done", label: S.stepLabel(f, "fixed"), at: main!.doneAt?.toISOString() ?? null, note: null, detail: S.fixedBy(f, main!), ...ticket, actions: [] }
    : work[3]!;
  const move: C.FixStep = {
    stage: "confirmed",
    kind: "move",
    state: "done",
    label: `Moved to ${moved.unitCode}`,
    at: moved.at.toISOString(),
    note: null,
    detail: S.moveDetail(f),
    ...ticket,
    actions: [],
  };
  return [work[0]!, work[1]!, move, work[2]!, fixed];
}

/** The move as the last step after the steps that were reached, all done: nothing is "now" or "to do". */
export function movedHistory(f: CaseFacts, t: TicketFacts | undefined, now: Date): C.FixStep[] {
  const ticket = { ticketId: t?.id ?? null, ticketKey: t?.key ?? null };
  const done = (stage: C.CaseStage, at: Date | null, detail: string | null): C.FixStep => ({ stage, state: "done", label: S.stepLabel(f, stage), at: at?.toISOString() ?? null, note: null, detail, ...ticket, actions: [] });
  const out = [done("reported", f.createdAt, S.stepDetail(f, "reported", t, false, now))];
  if (t && (t.acceptedAt || t.assignedAt)) out.push(done("assigned", t.acceptedAt ?? t.assignedAt, S.stepDetail(f, "assigned", t, false, now)));
  if (t && (t.startedAt || t.etaSetAt)) out.push(done("in_progress", t.startedAt ?? t.etaSetAt, [S.stepDetail(f, "in_progress", t, false, now), S.blockedHistory(t, now, f.timeZone)].filter(Boolean).join(" ")));
  if (t?.doneAt) out.push(done("fixed", t.doneAt, S.fixedBy(f, t)));
  out.push({ stage: "confirmed", kind: "move", state: "done", label: `Moved to ${f.movedTo!.unitCode}`, at: f.movedTo!.at.toISOString(), note: null, detail: S.moveDetail(f), ...ticket, actions: [] });
  return out;
}

/** The ticket the fix's steps follow: on a case closed by a move, the live job it released or none. */
export function stepsTicketOf(f: CaseFacts, main: TicketFacts | undefined): TicketFacts | undefined {
  if (!(CLOSED.includes(f.status) && f.movedTo)) return main;
  const released = f.releasedByMove ? f.tickets.find((t) => t.id === f.releasedByMove) : undefined;
  return released && released.status !== "cancelled" ? released : undefined;
}

export type Candidates = { name: string; note: string; id?: string }[];

/**
 * What needs a decision at the top of the fix, in the order the Fix tab puts them:
 * (a) nobody has taken the job the guest waits for → "Who takes …?";
 * (b) the guest says it is not fixed after the job was marked done;
 * (c) a suggestion that touches the guest in house (a move, work for this stay);
 * (d) the owner's answer that needs a move from the team (declined, a question, the warranty);
 * (e) waiting for the owner (a quiet state for 15 minutes after the ask or the last reminder, or while
 *     anything above is there);
 * (f) the rest: later work nobody has taken, other suggestions, then an approval that only informs.
 * Or a word that nothing is needed. `candidates`: who could take each untaken job, by ticket id (a
 * plain list is the first job's). `needs`: the case's needs in the board's order (the one the board's
 * row shows first): the callouts they point at go first, in that order, so the row and the open
 * callout agree; the rest keep the order above. Waiting for the owner is a status line for
 * OWNER_REPLY_MS after the ask or the last reminder, and whenever something is above it.
 */
/** The guest's last words say they are fine now ("nvm, I don't need it", "alles gut, danke"). */
const NO_LONGER_NEEDED = /\b(nvm|never ?mind|no longer need|(do ?n[o']?t|no) need (it|this|that|anything|help)|not needed anymore|all good|i'?m good|i am good|it'?s fine now|sorted( it)?|forget it|figured it out|works now|brauche? (es |das )?nicht( mehr)?|hat sich erledigt|alles gut|schon gut|non serve( più)?|tutto a posto)\b/i;

function withdrawnOf(f: CaseFacts): C.FixCallout | null {
  const last = f.lastGuestMessage;
  if (f.origin !== "guest" || !f.guest || !last || !NO_LONGER_NEEDED.test(last.text)) return null;
  const guest = S.firstName(f.guest.name);
  return { kind: "withdrawn", guestName: guest, title: S.withdrawnTitle(guest), body: S.withdrawnBody(guest, last.text) };
}

export function calloutsOf(
  f: CaseFacts,
  stage: C.CaseStage,
  main: TicketFacts | undefined,
  candidates: Candidates | Record<string, Candidates>,
  now: Date,
  need: NeedsYou | null = null,
  viewer: Viewer = { staffId: null, name: null },
  needs: NeedsYou[] = [],
): C.FixCallout[] {
  // A closed case keeps callouts only for work still open on it (the lock after the guest confirmed).
  const closed = CLOSED.includes(f.status);
  if (closed && !openWorkOf(f).length) return [];
  const a: C.FixCallout[] = [];
  const b: C.FixCallout[] = [];
  const c: C.FixCallout[] = [];
  const d: C.FixCallout[] = [];
  const e: C.FixCallout[] = [];
  const rest: C.FixCallout[] = [];
  const info: C.FixCallout[] = [];

  // The guest asks for a refund: a place to decide it, first, as the board's row says it.
  const money = [...(need ? [need] : []), ...needs].find((n) => n.reason === "guest_waiting" && (n.handoverKind === "money" || n.alsoRefund));
  if (money && f.guest) a.push(refundRequestOf(f, money.since));

  const untaken = untakenAllOf(f, main, need, now, !!viewer.staffId);
  untaken.forEach((t, i) => {
    // One thing, asked once: the money hand-over is the refund callout's; whoever decides it has the job.
    if (money && t.playbookStep === HANDOVER_STEP && t.handoverKind === "money") return;
    const who = Array.isArray(candidates) ? (i === 0 ? candidates : []) : (candidates[t.id] ?? []);
    const body = S.unassignedBody(f, t, now);
    const callout: C.FixCallout = { kind: "unassigned", ticketId: t.id, title: S.whoTakes(t), ticketKey: t.key, body, candidates: who };
    // The job the guest waits for (or the one the case follows) comes first; later work after the guest's matters.
    (t === main || t.guestFacing ? a : rest).push(callout);
  });

  // The guest wrote something else after "is it fixed?": the colleague who read it decides, first.
  if (!closed && stage === "fixed" && main && f.afterQuestion) {
    const w = f.afterQuestion.words;
    const g = f.guest ? S.firstName(f.guest.name) : "The guest";
    const at = f.afterQuestion.at ? ` at ${S.clock(f.afterQuestion.at, f.timeZone)}` : "";
    a.unshift({
      kind: "guest_answered",
      ticketId: main.id,
      title: `${g} wrote${S.translatedFrom(w)}: ${S.quote(w.text, 120)}`,
      body: `After Fixie asked${at} ${S.askedWhat(f.afterQuestion.question, g)}. What it means is your call.`,
      ...(w.original ? { quote: { original: w.original, ...(w.from ? { lang: w.from } : {}) } } : {}),
    });
  }

  // The guest says it is not fixed (ticketHistory's `notFixed`), as the board reads it.
  for (const t of f.tickets) {
    if (!t.notFixed || t.status !== "todo") continue;
    const text = S.notFixedText(f, t);
    if (!text) continue;
    const asked = (f.teamNotes ?? []).some((n) => n.at.getTime() >= t.notFixed!.at.getTime() && n.text.includes(S.notFixedMark(t)));
    b.push({ kind: "not_fixed", ticketId: t.id, ticketKey: t.key, ...text, reopenedAt: t.notFixed.at.toISOString(), asked });
  }

  // A guest lives with a timed hold: guest communication decides what happens with them.
  for (const t of f.tickets) {
    const who = OPEN(t) ? guestDecisionOf(f, t, now) : null;
    if (!who) continue;
    // Its three actions are for the colleague who decides; everyone else reads the row.
    // Exactly the person the api accepts (`mayDecideForGuest`), never a lead chasing it.
    if (!decidesForGuest(f, viewer, now)) continue;
    const own = guestInHouse(f, now) && who.name === f.guest?.name;
    c.push({
      kind: "hold_with_guest",
      ticketId: t.id,
      title: S.guestProblem({ ...f, guest: { name: who.name, checkOut: f.guest?.checkOut ?? now } }, now),
      body: S.holdLine(f, t, now),
      guestName: who.name,
      until: t.eta!.toISOString(),
      canMove: own,
      leaveLabel: `Leave it until ${S.whenShort(t.eta!, now, f.timeZone)}`,
    });
  }

  // A closed case keeps suggestions about its open work; one closed by moving the guest all that are left.
  const pending = pendingSuggestions(f).filter((x) => !closed || (movedOut(f) && openWorkOf(f).length > 0) || openWorkOf(f).some((t) => t.id === x.ticketId));
  const guestComms = viewer.team === "guest_communication";
  // Only the first suggestion that touches the guest is titled with the guest's problem (one
  // line each, never the same title twice); the others say what Fixie suggests.
  let guestTitled = false;
  for (const sug of pending) {
    const forGuest = touchesGuest(f, sug);
    const asGuest = forGuest && guestComms && !!f.guest && !guestTitled;
    if (asGuest) guestTitled = true;
    const text =
      asGuest && f.guest
        ? { title: S.guestProblem(f, now), body: S.guestSuggestionSentence(f, sug, f.tickets, main, now) }
        : { title: `Fixie suggests ${S.suggestionPhrase(sug, f.tickets, f.guest ? S.firstName(f.guest.name) : null)}`, body: S.firstSentenceOf(sug.reason) };
    (forGuest ? c : rest).push({ kind: "suggestion", ...text, suggestion: sug, forGuest });
  }

  for (const t of f.tickets) {
    if (!OPEN(t) || !t.ownerApproval) continue;
    const ap = t.ownerApproval;
    const ownerName = t.ownerName ?? ap.ownerId;
    const base = { kind: "owner_approval" as const, ticketId: t.id, ownerName, limitEur: t.ownerLimitEur ?? 0, approval: ap, mayEstimate: mayEstimate(t, viewer) };
    if (ap.status === "pending") {
      // Counted from the ask, or from the last reminder of this job's cost approval.
      const paper = f.documents.find((x) => x.kind === "cost_approval" && x.status === "waiting_signature" && (!x.ref || x.ref.startsWith(`${t.id}@`)));
      const from = Math.max(Date.parse(ap.requestedAt), paper?.remindedAt ? Date.parse(paper.remindedAt) : 0);
      const remindAt = new Date(from + OWNER_REPLY_MS);
      e.push({ ...base, remindAt: remindAt.toISOString(), quiet: now < remindAt });
      continue;
    }
    // An old "no" is not the decision at hand once the ticket was blocked again for something else.
    if (ap.status === "declined" && t.status === "blocked" && !S.declinedNow(t)) continue;
    // A granted approval is news only until something newer happened on the case.
    if (ap.status === "approved" && approvalOvertaken(f, t)) continue;
    // The newest unsent warranty claim for this same job, when the owner's note mentions the warranty.
    const paper = mentionsWarranty(ap.note)
      ? f.documents
          .filter((x) => x.kind === "warranty_claim" && (x.status === "needs_ok" || x.status === "draft") && x.ref === t.id)
          .sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0]
      : undefined;
    const supplier = paper ? paper.title.replace(/^Warranty claim to\s+/i, "") || "the service company" : null;
    const callout: C.FixCallout = paper
      ? { ...base, claim: { documentId: paper.id, supplier: supplier! }, title: `${ownerName} mentions the warranty`, body: `A claim to ${supplier} is ready to read and send.` }
      : { ...base, claim: null };
    // A "no", or a "yes" with a question or the warranty in it, needs a move from the team; a plain "yes" only informs.
    if (ap.status === "declined" || paper || (!!ap.note && ap.note.includes("?"))) d.push(callout);
    else info.push(callout);
  }
  let out = [...a, ...b, ...c, ...d, ...e, ...rest, ...info];
  // The board's order first (the needs it ranks), then the rest as above.
  const led: C.FixCallout[] = [];
  for (const n of needs) {
    const key = calloutOfNeed(n);
    const hit = key ? out.find((x) => calloutKey(x) === key && !led.includes(x)) : undefined;
    if (hit) led.push(hit);
  }
  out = [...led, ...out.filter((x) => !led.includes(x))];
  const gone = closed ? null : withdrawnOf(f);
  if (gone) out.unshift(gone);
  // Waiting for the owner is a state while anything is above it, or in its first minutes.
  out.forEach((x, i) => {
    if (x.kind === "owner_approval" && x.approval.status === "pending") x.quiet = now.getTime() < Date.parse(x.remindAt!) || i > 0;
  });
  // "Nothing needed" only when nothing is: a case that needs the viewer without a callout of its own
  // (late, a guest waiting) has none, and its stuck step or the chat carries it.
  // The viewer's own open work is not "nothing needed": the step carries it, with its actions.
  const yours = !!main && OPEN(main) && isMine(main, viewer);
  if (!out.length && !need && !closed && !yours) out.push({ kind: "nothing_needed", body: S.nothingNeeded(f, stage, main) });
  return out;
}

/** A refund paper that is a lead's move: it waits for their OK, or its pay job was cancelled. */
export const waitsForLead = (d: Pick<C.DocumentSummary, "status" | "kind" | "waitingFor">) =>
  !!d.waitingFor?.length && (d.status === "waiting_lead" || (d.kind === "compensation" && d.status === "sent"));

/**
 * The guest's money request that is still open: asked, no "No refund" since, no refund sent
 * since, and none waiting for a lead (then it is the lead's move, named on the paper).
 */
export function openRefundAsk(f: Pick<CaseFacts, "refundMarks" | "documents">): { at: Date } | null {
  const refunds = f.documents.filter((d) => d.kind === "compensation");
  if (refunds.some((d) => d.status === "waiting_lead")) return null;
  const sent: RefundMark[] = refunds.flatMap((d) => (d.status === "sent" && d.sentAt ? [{ kind: "decided" as const, at: new Date(d.sentAt) }] : []));
  const at = refundAskOpenSince([...(f.refundMarks ?? []), ...sent]);
  return at ? { at } : null;
}

/**
 * "Sofia asks for a refund": the refund paper not sent yet if there is one (Fixie's draft,
 * one waiting for a lead), and one sentence on where it stands.
 */
export function refundRequestOf(f: Pick<CaseFacts, "guest" | "documents" | "refundMarks" | "timeZone">, since?: Date): Extract<C.FixCallout, { kind: "refund_request" }> {
  const first = S.firstName(f.guest?.name ?? "The guest");
  const open = [...f.documents].filter((d) => d.kind === "compensation" && ["draft", "needs_ok", "waiting_lead"].includes(d.status)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const waits = open?.status === "waiting_lead" ? (open.waitingFor ?? []).map((l) => S.firstName(l.name)).join(" or ") : null;
  const body = !open
    ? `Fixie writes the refund paper with a suggested amount. You set what goes out, or say there is none.`
    : waits
      ? `Waiting for ${waits}. ${open.line}`
      : open.line;
  const at = openRefundAsk(f)?.at ?? since;
  // Under another callout it stays one line until decided: "Priya asked for a refund at 11:43. Not decided."
  const line = at ? `${first} asked for a refund at ${S.clock(at, f.timeZone)}. ${waits ? `Waiting for ${waits}.` : "Not decided."}` : `${first} asks for a refund`;
  return { kind: "refund_request", title: `${first} asks for a refund`, body, documentId: open?.id ?? null, guestName: f.guest?.name ?? "The guest", line };
}

/** The callout a need of the board points at, by key: who takes the job, not fixed, the suggestion, the owner. */
export function calloutOfNeed(n: NeedsYou): string | null {
  if (n.reason === "guest_waiting" && (n.handoverKind === "money" || n.alsoRefund)) return "refund_request";
  if ((n.reason === "unassigned" || n.reason === "late") && n.ticket) return `unassigned:${n.ticket.id}`;
  if (n.reason === "not_fixed" && n.ticket) return `not_fixed:${n.ticket.id}`;
  if (n.reason === "decision" && n.suggestion) return n.suggestion.id;
  if (n.reason === "blocked" && n.ticket && n.guestDecision) return `hold_with_guest:${n.ticket.id}`;
  if (n.reason === "blocked" && n.ticket) return `owner_approval:${n.ticket.id}`;
  return null;
}

/**
 * The Fix tab's callouts for this viewer, in the board's order: the need the board's row
 * shows (cardOf's) first, then the case's other needs (needsOf), then the rest.
 */
export function fixCalloutsOf(
  f: CaseFacts,
  viewer: Viewer,
  now: Date,
  candidates: Candidates | Record<string, Candidates>,
  card: { need: NeedsYou | null; stage: C.CaseStage; main: TicketFacts | undefined } = cardOf(f, viewer, now),
): C.FixCallout[] {
  const needs = [...(card.need ? [card.need] : []), ...needsOf(f, viewer, now)];
  return calloutsOf(f, card.stage, card.main, candidates, now, card.need, viewer, needs);
}

/** The key the console knows a callout by (the same rule as the Fix tab's). */
export const calloutKey = (c: C.FixCallout) => (c.kind === "suggestion" ? c.suggestion.id : "ticketId" in c ? `${c.kind}:${c.ticketId}` : c.kind);

/** A callout's title, as its line in the list says it. */
export function calloutTitle(c: C.FixCallout): string {
  switch (c.kind) {
    case "guest_answered":
      return c.title;
    case "nothing_needed":
      return "Nothing needed from you";
    case "refund_request":
      return c.line ?? c.title;
    case "unassigned":
      return c.title ?? "Who takes this?";
    case "not_fixed":
    case "suggestion":
    case "hold_with_guest":
    case "withdrawn":
      return c.title;
    case "owner_approval":
      if (c.title) return c.title;
      if (c.approval.status === "declined") return "The owner declined";
      if (c.approval.status === "approved") return `The owner approved €${c.approval.amountEur.toLocaleString("en-GB")}`;
      return "Waiting for the owner";
  }
}

/**
 * The Fix tab's top, decided here: the callout it opens on (the first that is not a status
 * line) and every line under it in order. A second job nobody has taken reads "Nobody has taken “…”
 * either"; Fixie's suggestions that do not touch the guest share one line; waiting for the owner
 * while it is a state is a status line; papers that wait for an OK (not the claim the owner's answer
 * points at) come last. The console lists them all but the one that is open. Pure.
 */
export function fixTopOf(callouts: C.FixCallout[], f: Pick<CaseFacts, "documents" | "tickets">, closed: boolean, first: NeedsYou | null = null, viewer: Viewer = { staffId: null, name: null }): { lead: string | null; lines: C.FixLine[] } {
  const isStatus = (c: C.FixCallout) => c.kind === "owner_approval" && c.approval.status === "pending" && !!c.quiet;
  // The board's row is about a paper: the paper's line comes first and no callout opens over it.
  const paperFirst = first?.reason === "document";
  const lead = paperFirst ? undefined : callouts.find((c) => !isStatus(c));
  const lines: C.FixLine[] = [];
  const grouped = callouts.filter((c) => c.kind === "suggestion" && !c.forGuest);
  const firstUntaken = callouts.find((c) => c.kind === "unassigned");
  for (const c of callouts) {
    if (grouped.includes(c)) {
      if (c === grouped[0]) lines.push({ kind: "suggestions", keys: grouped.map(calloutKey) });
      continue;
    }
    if (isStatus(c)) {
      lines.push({ kind: "owner_status", key: calloutKey(c) });
      continue;
    }
    const either = c.kind === "unassigned" && c !== firstUntaken ? f.tickets.find((t) => t.id === c.ticketId) : undefined;
    lines.push({ kind: "callout", key: calloutKey(c), label: either ? `Nobody has taken “${either.title}” either` : calloutTitle(c) });
  }
  const claimed = new Set(callouts.flatMap((c) => (c.kind === "owner_approval" && c.claim ? [c.claim.documentId] : [])));
  const papers = closed ? [] : f.documents.filter((x) => x.status === "needs_ok" && !claimed.has(x.id));
  const paper: C.FixLine | null =
    papers.length === 1 ? { kind: "paper", documentId: papers[0]!.id, label: `${papers[0]!.title} waits for your OK` } : papers.length > 1 ? { kind: "paper", documentId: null, label: `${papers.length} papers wait for your OK` } : null;
  if (paper) paperFirst ? lines.unshift(paper) : lines.push(paper);
  // A refund waiting for a lead: who it waits for.
  for (const x of f.documents.filter((d) => waitsForLead(d) && (!closed || d.status === "sent"))) {
    const mine = !!viewer.staffId && (x.waitingFor ?? []).some((l) => l.id === viewer.staffId);
    const who = (x.waitingFor ?? []).map((l) => S.firstName(l.name)).join(" or ") || "a lead";
    const label = x.status === "sent" ? x.line : `${x.title} waits for ${mine ? "your OK" : who}`;
    const line: C.FixLine = { kind: "paper", documentId: x.id, label };
    paperFirst && first?.document?.id === x.id ? lines.unshift(line) : lines.push(line);
  }
  return { lead: lead ? calloutKey(lead) : null, lines };
}

/**
 * A suggestion that touches the guest in house (item c): a move, or new work for this stay
 * (a compensation, a hotel shower). A change to a job is the team's, listed with the rest.
 */
export function touchesGuest(f: Pick<CaseFacts, "guest" | "guestNowIn" | "movedTo">, s: C.TicketSuggestion): boolean {
  const guestInHouse = !!f.guest && !f.guestNowIn && !f.movedTo;
  return s.change.kind === "relocate" || (s.change.kind === "create" && s.change.scope === "reservation" && guestInHouse);
}
