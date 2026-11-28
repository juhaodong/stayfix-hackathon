import type { EntityManager } from "@mikro-orm/postgresql";
import type * as C from "@stayfix/contracts";
import { Logger } from "@nestjs/common";
import { getPlaybook, traceOf, type TraceFacts } from "@stayfix/playbook";
import { CaseSchema, EventSchema, MessageSchema, SuggestionSchema, TicketSchema } from "../entities/index.js";

/** Events that move a case through its playbook: its trace is written again with them. */
const MOVES = (e: C.DomainEvent) =>
  e.type.startsWith("case.") ||
  e.type === "ticket.created" ||
  e.type === "ticket.status_changed" ||
  e.type === "ticket.sla_breached" ||
  e.type === "suggestion.proposed" ||
  e.type === "suggestion.resolved" ||
  e.type === "reservation.relocated";

const caseOf = (e: C.DomainEvent): string | null => ("caseId" in e && typeof e.caseId === "string" ? e.caseId : null);

/**
 * `guest_case.playbook_trace`: where a case is in its playbook (the Work tab's "Playbook",
 * `PlaybookProgress`), written in the same transaction as the events that move it (EventBus runs this
 * before every commit), from the case's stored facts by the pure `traceOf`. Team only: never in a
 * guest's or an owner's view.
 */
export async function traceCases(em: EntityManager, events: readonly C.DomainEvent[]): Promise<void> {
  const ids = [...new Set(events.filter(MOVES).flatMap((e) => caseOf(e) ?? []))];
  for (const id of ids) {
    // A read model never stops the work: each case in a savepoint of its own, so a
    // failed read or trace rolls back only the trace; the case keeps the trace it had.
    try {
      await em.transactional((inner) => retrace(inner, id));
    } catch (err) {
      log.warn(`trace of ${id} not written: ${(err as Error).message}`);
    }
  }
}

const log = new Logger("PlaybookTrace");

/** The trace builder, through a seam a test can make fail. */
export const tracer = { traceOf };

/** Write a case's trace again from what is stored now (inside the caller's transaction). */
export async function retrace(em: EntityManager, caseId: string): Promise<void> {
  const c = await em.findOne(CaseSchema, caseId, { populate: ["reservation", "unit"] });
  if (!c) return;
  const playbook = getPlaybook(c.playbookId);
  if (!playbook) {
    c.playbookTrace = null;
    return;
  }
  const [events, tickets, suggestions] = await Promise.all([
    em.find(EventSchema, { caseId }, { orderBy: { at: "asc", id: "asc" } }),
    em.find(TicketSchema, { case: caseId }),
    em.find(SuggestionSchema, { case: caseId, status: "pending" }),
  ]);
  const payloads = events.map((e) => e.payload);
  const opened = new Date(c.createdAt.getTime() + 5_000);
  const words =
    (await em.findOne(MessageSchema, { conversation: c.conversation.id, role: "guest", audience: "everyone", createdAt: { $lte: opened } }, { orderBy: { createdAt: "desc" } })) ??
    (await em.findOne(MessageSchema, { conversation: c.conversation.id, role: "guest", audience: "everyone" }, { orderBy: { createdAt: "asc" } }));

  const escalations = payloads.filter((e): e is Extract<C.DomainEvent, { type: "case.escalated" }> => e.type === "case.escalated");
  const last = escalations.at(-1);
  const skipped = escalations.find((e) => e.selfHelp?.outcome === "skipped");
  const severityChange = payloads.filter((e): e is Extract<C.DomainEvent, { type: "case.severity_changed" }> => e.type === "case.severity_changed").at(-1);
  const late = payloads.some((e) => e.type === "ticket.sla_breached");
  const raisedBy = !severityChange ? null : severityChange.actor.type === "staff" ? severityChange.actor.name : severityChange.actor.type === "agent" ? "Fixie" : late ? "late" : "by the rules";

  const closing = payloads.filter((e): e is Extract<C.DomainEvent, { type: "case.status_changed" }> => e.type === "case.status_changed" && (e.to === "resolved" || e.to === "closed")).at(-1);
  const isClosed = c.status === "resolved" || c.status === "closed";
  const moved = payloads.some((e) => e.type === "reservation.relocated");
  const ended: TraceFacts["ended"] =
    isClosed && closing
      ? { at: new Date(closing.at), how: moved ? "moved" : closing.unconfirmed || closing.actor.type === "staff" ? "closed" : "confirmed" }
      : null;

  const doneAt = (ticketId: string) => {
    const e = payloads.filter((x) => x.type === "ticket.status_changed" && x.ticketId === ticketId && (x.to === "done" || x.to === "cancelled")).at(-1);
    return e ? new Date(e.at) : null;
  };
  const ids = new Set(playbook.tickets.map((t) => t.id));

  c.playbookTrace = tracer.traceOf({
    playbook,
    revision: c.playbookRevision ?? null,
    startedAt: c.createdAt,
    guestText: words?.text ?? null,
    vars: { unit: { code: c.unit.name } },
    guestFirst: c.reservation ? (c.reservation.guest.fullName.split(/\s+/)[0] ?? null) : null,
    severity: { current: c.severity, raisedBy },
    stepsHandedAt: c.stepsHandedAt ?? null,
    skippedBy: skipped?.selfHelp?.skippedBy ? { phrase: skipped.selfHelp.skippedBy, at: new Date(skipped.at) } : null,
    escalation: last ? { at: new Date(last.at), firedRules: last.firedRules, opened: last.opened, skipped: last.skipped, selfHelp: last.selfHelp } : null,
    jobs: tickets.flatMap((t) => (t.playbookStep && ids.has(t.playbookStep) ? [{ templateId: t.playbookStep, key: t.key, status: t.status, createdAt: t.createdAt, doneAt: doneAt(t.id) }] : [])),
    suggestedTeams: suggestions.flatMap((s) => (s.change.kind === "create" ? [s.change.team] : [])),
    ended,
    workedAt: ended && !last && c.stepsHandedAt && ended.how === "confirmed" ? ended.at : null,
  });
}
