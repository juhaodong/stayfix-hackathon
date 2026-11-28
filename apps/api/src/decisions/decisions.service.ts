import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import type * as C from "@stayfix/contracts";
import { DocumentSchema } from "../documents/document.entity.js";
import { DocumentsService } from "../documents/documents.service.js";
import { toDecisionDto } from "../domain/decisions.js";
import { OwnersService } from "../domain/owners.service.js";
import { maskNames } from "../domain/privacy.js";
import { scopeUnitIds } from "../domain/tickets.service.js";
import { CaseSchema, DecisionSchema, ReservationSchema, TicketSchema, UnitSchema, type Decision } from "../entities/index.js";
import { AccessService } from "../http/access.js";
import { DecidersService } from "../http/deciders.js";
import { OwnerPortalService } from "../read/owner-portal.service.js";

const DAY = 86_400_000;
type Partner = readonly string[] | null;

/**
 * Decisions: one resource for everything somebody must say yes or no
 * to before it goes on: the owner on a repair above their limit, a lead on a refund above
 * the manager's. Deciding goes through the path that kind always took (OwnersService, the refund's
 * lead answer in DocumentsService), so what it writes is the same; only the door is one.
 */
@Injectable()
export class DecisionsService {
  private readonly log = new Logger(DecisionsService.name);

  constructor(
    private readonly em: EntityManager,
    private readonly owners: OwnersService,
    private readonly documents: DocumentsService,
    private readonly portal: OwnerPortalService,
    private readonly access: AccessService,
    private readonly deciders: DecidersService,
  ) {}

  /**
   * An owner: their own decisions (any status, newest first), guests' names masked. A colleague:
   * `mine` what they may answer now (a lead's open refunds within their managers), `all` the open ones
   * and those decided in the last 30 days, within what they may see.
   */
  async list(scope: C.DecisionScope, actor: C.Actor, partner: Partner, now = new Date()): Promise<C.DecisionRow[]> {
    const em = this.em.fork();
    if (actor.type === "owner") {
      const rows = await em.find(DecisionSchema, { decider: "owner", deciderId: actor.ownerId }, { orderBy: { askedAt: "desc" }, limit: 50 });
      return this.rows(rows, { forOwner: true });
    }
    const rows = await em.find(DecisionSchema, { $or: [{ status: "open" }, { decidedAt: { $gte: new Date(now.getTime() - 30 * DAY) } }] }, { orderBy: { askedAt: "desc" } });
    const managers = await this.managersOf(rows);
    const seen = rows.filter((d) => !partner || partner.includes(managers.get(d.id) ?? ""));
    if (scope === "all") return this.rows(seen, { forOwner: false });
    const mine: Decision[] = [];
    for (const d of seen) if (d.status === "open" && d.decider === "lead" && (await this.deciders.isLead(actor, managers.get(d.id) ?? ""))) mine.push(d);
    return this.rows(mine, { forOwner: false });
  }

  async decide(id: string, input: C.DecideDecision, actor: C.Actor, partner: Partner): Promise<C.DecidedDecision> {
    const em = this.em.fork();
    const d = await em.findOne(DecisionSchema, id);
    if (!d) throw new NotFoundException(`No decision ${id}`);
    if (d.kind === "owner_cost") {
      // Only the owner it waits for decides it; to anyone else it is not there.
      if (actor.type !== "owner" || actor.ownerId !== d.deciderId || !d.ticketId) throw new NotFoundException(`No decision ${id}`);
      const ticket = await this.owners.decide(d.ticketId, actor.ownerId, { approved: input.outcome === "approve", ...(input.note ? { note: input.note } : {}) }, actor);
      // The cost approval is signed (or declined) and the supplier order is ready before we answer; the decision stands either way.
      if (ticket.caseId) await this.documents.syncCase(ticket.caseId).catch((err: Error) => this.log.warn(`documents after ${ticket.key}'s decision: ${err.message}`));
      const outcome = await this.portal.outcomeAfterDecision(actor.ownerId, ticket.id).catch(() => null);
      const [decided] = await this.rows([await this.em.fork().findOneOrFail(DecisionSchema, id)], { forOwner: true });
      return { decision: decided!, outcome };
    }
    // A refund above the limit: a lead of the manager, within what the caller may see.
    if (actor.type === "owner" || !d.documentId) throw new NotFoundException(`No decision ${id}`);
    if (partner && !partner.includes((await this.managersOf([d])).get(d.id) ?? "")) throw new NotFoundException(`No decision ${id}`);
    const doc = await this.documents.decide(d.documentId, { decision: input.outcome, ...(input.note ? { note: input.note } : {}) }, actor);
    const [document] = await this.documents.forCaller([doc], actor);
    return { decision: toDecisionDto(await this.em.fork().findOneOrFail(DecisionSchema, id)), document };
  }

  /** Each decision's manager: by its case's apartment, else its job's. */
  private async managersOf(rows: Decision[]): Promise<Map<string, string>> {
    const byCase = await this.access.managersOf("case", [...new Set(rows.flatMap((d) => (d.case ? [d.case.id] : [])))]);
    const byTicket = await this.access.managersOf("ticket", [...new Set(rows.flatMap((d) => (!d.case && d.ticketId ? [d.ticketId] : [])))]);
    return new Map(rows.map((d) => [d.id, (d.case ? byCase.get(d.case.id) : d.ticketId ? byTicket.get(d.ticketId) : undefined) ?? ""]));
  }

  /** What each is about: the case's key, the job's or paper's title, the apartment; an owner's without guests' names. */
  private async rows(rows: Decision[], { forOwner }: { forOwner: boolean }): Promise<C.DecisionRow[]> {
    const em = this.em.fork();
    const cases = new Map((await em.find(CaseSchema, { id: { $in: rows.flatMap((d) => (d.case ? [d.case.id] : [])) } }, { fields: ["id", "key", "unit", "reservation"] })).map((c) => [c.id, c]));
    const tickets = new Map((await em.find(TicketSchema, { id: { $in: rows.flatMap((d) => (d.ticketId ? [d.ticketId] : [])) } }, { fields: ["id", "title", "scope"] })).map((t) => [t.id, t]));
    const papers = new Map((await em.find(DocumentSchema, { id: { $in: rows.flatMap((d) => (d.documentId ? [d.documentId] : [])) } }, { fields: ["id", "title"] })).map((p) => [p.id, p]));
    const unitIds = [...new Set([...[...cases.values()].map((c) => c.unit.id), ...[...tickets.values()].flatMap((t) => scopeUnitIds(t.scope).slice(0, 1))])];
    const units = new Map((await em.find(UnitSchema, { id: { $in: unitIds } }, { fields: ["id", "idReference"] })).map((u) => [u.id, u.idReference]));
    const guests = forOwner
      ? (await em.find(ReservationSchema, { id: { $in: [...cases.values()].flatMap((c) => (c.reservation ? [c.reservation.id] : [])) } }, { fields: ["id", "guest"] })).map((r) => r.guest.fullName)
      : [];
    return rows.map((d) => {
      const c = d.case ? cases.get(d.case.id) : undefined;
      const t = d.ticketId ? tickets.get(d.ticketId) : undefined;
      const dto = toDecisionDto(d);
      const about = t?.title ?? (d.documentId ? papers.get(d.documentId)?.title : undefined) ?? "";
      const place = (c ? units.get(c.unit.id) : t ? units.get(scopeUnitIds(t.scope)[0] ?? "") : undefined) ?? null;
      const mask = (s: string | null) => (s && forOwner ? maskNames(s, guests) : s);
      return { ...dto, reason: mask(dto.reason)!, facts: mask(dto.facts), note: mask(dto.note), caseKey: c?.key ?? null, about: mask(about)!, place };
    });
  }
}
