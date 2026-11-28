import type * as C from "@stayfix/contracts";

type Row = { at: Date; payload: C.DomainEvent };

/**
 * What holds now for one job, read from its own events since it was last reopened (a reopen
 * starts a new story: who has it, accepted or not, the time that stands, on hold, done). The one
 * reading the guest's line, the hold's words and the copilot's facts share, so none of them tells an
 * older story than the job's.
 */
export interface JobNow {
  /** Who has it now (null: nobody). */
  assignee: string | null;
  /** Accepted by the one who has it now (not passed on or given back since). */
  accepted: boolean;
  acceptedAt: Date | null;
  /** The time that stands now (null: none, never given or no longer holding). */
  eta: Date | null;
  /** A time was given in this story and no longer holds (handed back, cleared, a decision). */
  etaWithdrawn: boolean;
  status: C.TicketStatus | null;
  onHold: boolean;
  /** When the current hold began, and the time that stood at that moment (null: none stood). */
  holdSince: Date | null;
  etaAtHold: Date | null;
  doneAt: Date | null;
  /** The story began when the guest said it is not fixed (the job went back to the one who did it). */
  notFixedAt: Date | null;
  /** Still with the person who did it since then (not passed to someone else, not accepted again). */
  backWithSame: boolean;
  /** A time was given in this story (since the last reopen), whether it still stands or not. */
  etaGiven: boolean;
  /** The time given before the one that stands now, in this story (a changed time). */
  previousEta: Date | null;
  /** The owner approved the cost after the last time given in this story (no time since). */
  approvedSinceTime: boolean;
}

/**
 * Two events of one job in the same millisecond (two quick calls) come back from the database in
 * any order: the order they can happen in decides (a time is given before the job is put on hold).
 */
const TIE: (e: C.DomainEvent) => number = (e) =>
  e.type === "ticket.created" ? 0 : e.type === "ticket.assigned" ? 1 : e.type === "ticket.status_changed" ? (["blocked", "done", "cancelled"].includes(e.to) ? 5 : 2) : e.type === "ticket.visit_ended" ? 2 : e.type === "ticket.eta_set" ? 3 : e.type === "decision.decided" ? 4 : 6;

export function jobNow(rows: readonly Row[]): JobNow {
  const fresh = (): JobNow => ({ assignee: null, accepted: false, acceptedAt: null, eta: null, etaWithdrawn: false, status: null, onHold: false, holdSince: null, etaAtHold: null, doneAt: null, notFixedAt: null, backWithSame: false, etaGiven: false, previousEta: null, approvedSinceTime: false });
  let s = fresh();
  let lastEtaSet: Date | null = null;
  for (const { at, payload: e } of [...rows].sort((a, b) => a.at.getTime() - b.at.getTime() || TIE(a.payload) - TIE(b.payload))) {
    if (e.type === "ticket.created") {
      s.status = "todo";
    } else if (e.type === "ticket.status_changed") {
      const reopened = (e.from === "done" || e.from === "cancelled") && e.to !== "done" && e.to !== "cancelled";
      if (reopened) {
        // A new story: the person stays on it (a reopen keeps the assignee), everything else starts over.
        const assignee = s.assignee;
        s = fresh();
        lastEtaSet = null;
        s.assignee = assignee;
        if (e.cause === "guest_not_fixed") {
          s.notFixedAt = at;
          s.backWithSame = !!assignee;
        }
      }
      s.status = e.to;
      if (e.to === "acknowledged" || e.to === "in_progress") {
        if (!s.accepted) s.acceptedAt = at;
        s.accepted = true;
        s.backWithSame = false;
      }
      if (e.to === "blocked") {
        s.onHold = true;
        s.holdSince = at;
        s.etaAtHold = s.eta;
      } else {
        s.onHold = false;
        s.holdSince = null;
        s.etaAtHold = null;
      }
      if (e.to === "done") s.doneAt = at;
      // Back from done or cancelled: an old time is no promise any more (TicketsService.applyStatus).
      if (reopened) s.eta = null;
      if (e.to === "todo" && !reopened && s.accepted) s.accepted = false; // given back or passed on: to do again
    } else if (e.type === "ticket.assigned") {
      if (e.assignee !== s.assignee) {
        s.accepted = false;
        s.acceptedAt = null;
        s.backWithSame = false;
      }
      s.assignee = e.assignee;
      if (e.etaCleared && s.eta) {
        s.eta = null;
        s.etaWithdrawn = true;
      }
    } else if (e.type === "ticket.visit_ended") {
      if (s.eta) s.etaWithdrawn = true;
      s.eta = null;
    } else if (e.type === "ticket.eta_set") {
      if (lastEtaSet) s.previousEta = lastEtaSet;
      lastEtaSet = new Date(e.eta);
      s.eta = new Date(e.eta);
      s.etaWithdrawn = false;
      s.etaGiven = true;
      s.approvedSinceTime = false;
    } else if (e.type === "decision.decided") {
      if (e.approved) s.approvedSinceTime = true;
      if (e.etaCleared && s.eta) {
        s.eta = null;
        s.etaWithdrawn = true;
      }
    }
  }
  return s;
}
