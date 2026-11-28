import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable } from "@nestjs/common";
import type { DomainEvent, StreamRefs } from "@stayfix/contracts";
import { scopeUnitIds } from "../domain/tickets.service.js";
import { CaseSchema, TicketSchema, UnitSchema } from "../entities/index.js";

/** How many tickets, cases and units are remembered for the refs before the memory starts again. */
const KEEP = 2_000;

/**
 * What a domain event touches, sent with it on /stream/ops so the console can refetch only
 * that: the case, the job's key, the apartment's code and the colleague who acted. A ticket's key,
 * case and apartment never change, so they are remembered; a lookup that fails leaves the ref out.
 */
@Injectable()
export class StreamRefsService {
  private readonly tickets = new Map<string, { key: string; caseId: string | null; unitId: string | null }>();
  private readonly caseUnits = new Map<string, string>();
  private readonly unitCodes = new Map<string, string>();

  constructor(private readonly em: EntityManager) {}

  async refsOf(e: DomainEvent): Promise<StreamRefs> {
    const x = e as Partial<Record<"ticketId" | "caseId" | "conversationId" | "unitId", string | null>>;
    const refs: StreamRefs = {};
    if (e.actor.type === "staff") refs.staffId = e.actor.staffId;
    try {
      const em = this.em.fork();
      const ticket = x.ticketId ? await this.ticket(em, x.ticketId) : null;
      if (ticket) refs.jobKey = ticket.key;
      const caseId = x.caseId ?? ticket?.caseId ?? (x.conversationId ? await this.latestCase(em, x.conversationId) : null);
      if (caseId) refs.caseId = caseId;
      const unitId = x.unitId ?? (caseId ? await this.caseUnit(em, caseId) : (ticket?.unitId ?? null));
      const code = unitId ? await this.unitCode(em, unitId) : null;
      if (code) refs.unitCode = code;
    } catch {
      // The refs are a help to refetch less; without them the console refetches by the event's type.
    }
    return refs;
  }

  private async ticket(em: EntityManager, id: string) {
    let t = this.tickets.get(id);
    if (!t) {
      const row = await em.findOne(TicketSchema, { id }, { fields: ["key", "case", "scope"] });
      if (!row) return null;
      t = { key: row.key, caseId: row.case?.id ?? null, unitId: scopeUnitIds(row.scope)[0] ?? null };
      remember(this.tickets, id, t);
    }
    return t;
  }

  /** A conversation's newest case (a message is about it), not remembered: a guest may start a new case. */
  private async latestCase(em: EntityManager, conversationId: string): Promise<string | null> {
    return (await em.findOne(CaseSchema, { conversation: conversationId }, { fields: ["id"], orderBy: { createdAt: "desc" } }))?.id ?? null;
  }

  private async caseUnit(em: EntityManager, caseId: string): Promise<string | null> {
    let u = this.caseUnits.get(caseId);
    if (!u) {
      const row = await em.findOne(CaseSchema, { id: caseId }, { fields: ["unit"] });
      if (!row) return null;
      u = row.unit.id;
      remember(this.caseUnits, caseId, u);
    }
    return u;
  }

  private async unitCode(em: EntityManager, unitId: string): Promise<string | null> {
    let c = this.unitCodes.get(unitId);
    if (!c) {
      const row = await em.findOne(UnitSchema, { id: unitId }, { fields: ["idReference"] });
      if (!row) return null;
      c = row.idReference;
      remember(this.unitCodes, unitId, c);
    }
    return c;
  }
}

function remember<V>(map: Map<string, V>, key: string, value: V) {
  if (map.size >= KEEP) map.clear();
  map.set(key, value);
}
