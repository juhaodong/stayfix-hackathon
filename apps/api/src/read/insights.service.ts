import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable } from "@nestjs/common";
import type * as C from "@stayfix/contracts";
import { getPlaybook } from "@stayfix/playbook";

import { HANDOVER_STEP } from "../domain/tickets.service.js";
import { CaseSchema, ConversationSchema, DecisionSchema, EventSchema, TicketSchema } from "../entities/index.js";
import { CLOSED } from "./facts/work.js";
import { INSIGHT_DAYS, insightsOf, type InsightCase } from "./insights.js";
import { JobViewService } from "./job-view.js";

const DAY = 86_400_000;

/** `GET /insights`: the last 30 days of one manager's apartments (or all of them), read from the event log. Queries only. */
@Injectable()
export class InsightsService {
  constructor(
    private readonly em: EntityManager,
    private readonly jobs: JobViewService,
  ) {}

  async insights(query: C.InsightsQuery, now = new Date()): Promise<C.Insights> {
    const em = this.em.fork();
    const from = new Date(now.getTime() - INSIGHT_DAYS * DAY);
    const mine = query.manager ? { unit: { manager: query.manager } } : {};

    const caseRows = await em.find(CaseSchema, { ...mine, $or: [{ createdAt: { $gte: from } }, { updatedAt: { $gte: from } }, { status: { $nin: CLOSED } }] }, { populate: ["unit"] });
    const caseIds = caseRows.map((c) => c.id);
    const tickets = caseIds.length ? await em.find(TicketSchema, { case: { $in: caseIds } }, { fields: ["id", "case"] }) : [];
    const cases: InsightCase[] = caseRows.map((c) => ({
      id: c.id,
      origin: c.origin ?? "guest",
      status: c.status,
      playbookId: c.playbookId ?? null,
      problem: getPlaybook(c.playbookId)?.title ?? "Other",
      ofApartment: getPlaybook(c.playbookId)?.problemOf === "apartment",
      unitCode: c.unit.idReference,
      unitName: c.unit.name,
      conversationId: c.conversation.id,
      ticketIds: tickets.filter((t) => t.case?.id === c.id).map((t) => t.id),
      openedAt: c.createdAt,
    }));

    const written = await em.find(EventSchema, { type: "message.received", at: { $gte: from } }, { fields: ["conversationId"] });
    const talked = [...new Set(written.flatMap((e) => (e.conversationId ? [e.conversationId] : [])))];
    const inScope = talked.length ? await em.find(ConversationSchema, { id: { $in: talked }, ...(query.manager ? { reservation: { unit: { manager: query.manager } } } : {}) }, { fields: ["id"] }) : [];
    const conversationIds = new Set([...inScope.map((c) => c.id), ...cases.map((c) => c.conversationId)]);

    const ticketIds = tickets.map((t) => t.id);
    const events = await em.find(
      EventSchema,
      { $or: [{ caseId: { $in: caseIds } }, { ticketId: { $in: ticketIds } }, { conversationId: { $in: [...conversationIds] } }] },
      { orderBy: { at: "asc" } },
    );

    const refunds = await em.find(DecisionSchema, { kind: "refund", outcome: "approved", decidedAt: { $gte: from, $lte: now }, ...(query.manager ? { case: mine } : {}) }, { fields: ["decider", "amountCents"] });

    const missed = await em.find(EventSchema, { type: { $in: ["ticket.sla_breached", "ticket.eta_missed"] }, at: { $gte: from, $lte: now } }, { fields: ["ticketId"] });
    const lateIds = [...new Set(missed.flatMap((e) => (e.ticketId ? [e.ticketId] : [])))];
    const answers = new Set((lateIds.length ? await em.find(TicketSchema, { id: { $in: lateIds }, $or: [{ handoverKind: { $ne: null } }, { playbookStep: HANDOVER_STEP }] }, { fields: ["id"] }) : []).map((t) => t.id));
    const late = (await this.jobs.viewsOf(lateIds.filter((id) => !answers.has(id)))).filter((j) => !query.manager || j.manager?.id === query.manager);

    return insightsOf({
      from,
      to: now,
      cases,
      events: events.map((e) => ({ at: e.at, actor: e.actor, caseId: e.caseId ?? null, conversationId: e.conversationId ?? null, ticketId: e.ticketId ?? null, payload: e.payload })),
      conversationIds,
      refunds: refunds.map((r) => ({ decider: r.decider, amountCents: r.amountCents })),
      lateTeams: late.map((j) => j.team),
    });
  }
}
