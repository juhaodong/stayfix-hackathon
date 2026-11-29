import type { DomainEvent, StreamRefs } from "@stayfix/contracts";

/**
 * Which queries a domain event can change, by the first element of their key: one row per
 * event type, so a new event type does not compile until it says what it refreshes. Every event can
 * move a case, so the board, the jobs and the open case always refresh. The refs that come with each
 * event (`StreamRefs`: the case, the job, the apartment, who acted) are passed in; a case's facts
 * reach other cases (the same apartment's arrivals, a move), so nothing is narrowed by them.
 */
const ALWAYS = ["board-cases", "jobs", "case"] as const;
// A guest starts or stops waiting: Teams and Apartments count that too.
const ROOM = [...ALWAYS, "messages", "teams", "apartments", "apartment"];
const JOB = [...ALWAYS, "teams", "apartments", "apartment", "relocation"];
const CASE = [...ALWAYS, "messages", "teams", "apartments", "apartment", "relocation"];
const PLAYBOOK = [...ALWAYS, "playbooks"];
const OTHER = [...ALWAYS];
// An apartment's own change: its page and the list.
const UNIT = [...ALWAYS, "apartments", "apartment"];

export const INVALIDATES: Record<DomainEvent["type"], readonly string[]> = {
  "conversation.started": ROOM,
  "conversation.members_changed": ROOM,
  "conversation.mode_changed": ROOM,
  "conversation.language_changed": ROOM,
  "message.received": ROOM,
  // A message got its English: only that room's thread and the board (handled where the stream is read).
  "message.translated": ROOM,
  "call.started": ROOM,
  "call.joined": ROOM,
  "call.ended": ROOM,
  "case.opened": CASE,
  "case.status_changed": CASE,
  "case.severity_changed": CASE,
  "case.steps_handed": CASE,
  "case.escalated": CASE,
  "case.guest_status_set": CASE,
  "case.hold_accepted": CASE,
  // The guest's money request and its decision: the case and its row (a refund taken back is its own decision.withdrawn).
  "case.refund_requested": CASE,
  "case.refund_settled": CASE,
  "ticket.created": JOB,
  "ticket.status_changed": JOB,
  "ticket.priority_changed": JOB,
  "ticket.scope_changed": JOB,
  "ticket.eta_set": JOB,
  "ticket.due_set": JOB,
  "ticket.rescheduled": JOB,
  "ticket.eta_missed": JOB,
  "ticket.visit_ended": JOB,
  "ticket.assigned": JOB,
  "ticket.comment": JOB,
  "ticket.guest_facing_changed": JOB,
  "ticket.sla_breached": JOB,
  "ticket.cost_estimated": JOB,
  "decision.requested": JOB,
  "decision.decided": JOB,
  "decision.withdrawn": JOB,
  // A visit's times, booking, the guest's answer and its end: the job, its case and the person's day.
  "appointment.offered": JOB,
  "appointment.booked": JOB,
  "appointment.entry_set": JOB,
  "appointment.reminded": JOB,
  "appointment.missed": JOB,
  "appointment.no_time_fits": JOB,
  "appointment.cancelled": JOB,
  "suggestion.proposed": OTHER,
  "suggestion.resolved": OTHER,
  "reservation.changed": CASE,
  "reservation.relocated": CASE,
  "reservation.times_changed": CASE,
  "unit.changed": UNIT,
  "lock.unlocked": UNIT,
  "lock.locked": UNIT,
  "door.opened": UNIT,
  "door.closed": UNIT,
  "lock.code_failed": UNIT,
  "lock.battery_low": UNIT,
  "lock.status_changed": UNIT,
  "reservation.checked_in": CASE,
  "unit.fixie_changed": UNIT,
  "device.set": UNIT,
  "playbook.proposal_changed": PLAYBOOK,
  "playbook.published": PLAYBOOK,
};

/** The query-key prefixes to refetch for an event; an unknown type (a newer api) refreshes what always does. */
export function queriesFor(type: string, _refs?: StreamRefs): readonly string[] {
  return (INVALIDATES as Record<string, readonly string[] | undefined>)[type] ?? OTHER;
}
