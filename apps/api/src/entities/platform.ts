import { defineEntity, p, type InferEntity } from "@mikro-orm/core";
import type { Actor, DomainEvent } from "@stayfix/contracts";

/** Platform: the append-only event log. */

/** Append-only event log. Every timeline (ticket, case, room, guest status) reads from here. */
export const EventSchema = defineEntity({
  name: "DomainEventRow",
  tableName: "domain_event",
  properties: {
    id: p.string().primary(),
    type: p.string().$type<DomainEvent["type"]>(),
    at: p.datetime(),
    actor: p.json<Actor>(),
    ticketId: p.string().nullable().index(),
    caseId: p.string().nullable().index(),
    conversationId: p.string().nullable().index(),
    payload: p.json<DomainEvent>(),
  },
});
export type DomainEventRow = InferEntity<typeof EventSchema>;
