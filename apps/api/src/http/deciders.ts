import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable } from "@nestjs/common";
import type { Actor } from "@stayfix/contracts";
import { loadTeams, MONEY_LEAD_KINDS } from "../domain/people.js";
import { ManagerSchema } from "../entities/index.js";

/**
 * Who may decide what, next to who may see what (`access.ts`). A **lead** is a person who
 * leads a guest communication or maintenance team of the manager (`MONEY_LEAD_KINDS`, `Team.leadId`: Jonas for
 * Arbio, Katrin for Isar Homes), within that
 * manager only: the same people the board treats as leads. A person nobody knows, the
 * system and owners lead nothing. The api enforces this; a button's look is not the rule.
 *
 * What needs a lead:
 * - `refund`: a refund above the manager's `refundLimitEur` for the booking (at or under it, anyone in the team sends it).
 * - `cancel_pay_job`: cancelling the job that pays a sent refund (only a lead).
 */
export type Decision = "refund" | "cancel_pay_job";

export interface Lead {
  id: string;
  name: string;
}

const TTL_MS = 5_000;

@Injectable()
export class DecidersService {
  private cache: { at: number; leads: Map<string, Lead[]>; limits: Map<string, number> } | null = null;

  constructor(private readonly em: EntityManager) {}

  private async load() {
    if (this.cache && Date.now() - this.cache.at < TTL_MS) return this.cache;
    const em = this.em.fork();
    const [teams, managers] = await Promise.all([loadTeams(em, {}, { id: "asc" }), em.find(ManagerSchema, {})]);
    const leads = new Map<string, Lead[]>();
    for (const t of teams) {
      // Only the teams whose leads decide money (Sven leads Local team Berlin, and decides none).
      if (!t.leadId || !MONEY_LEAD_KINDS.includes(t.kind)) continue;
      const name = (t.people ?? []).find((p) => p.id === t.leadId)?.name ?? t.leadId;
      const list = leads.get(t.manager.id) ?? [];
      if (!list.some((l) => l.id === t.leadId)) list.push({ id: t.leadId, name });
      leads.set(t.manager.id, list);
    }
    this.cache = { at: Date.now(), leads, limits: new Map(managers.map((m) => [m.id, m.refundLimitEur ?? 100])) };
    return this.cache;
  }

  /** The manager's leads, in a fixed order. */
  async leadsOf(managerId: string): Promise<Lead[]> {
    return (await this.load()).leads.get(managerId) ?? [];
  }

  /** Whether this caller leads people of this manager. */
  async isLead(actor: Actor, managerId: string): Promise<boolean> {
    if (actor.type !== "staff") return false;
    return (await this.leadsOf(managerId)).some((l) => l.id === actor.staffId);
  }

  /** A refund above this (cents) needs a lead of the manager. */
  async refundLimitCents(managerId: string): Promise<number> {
    return ((await this.load()).limits.get(managerId) ?? 100) * 100;
  }

  /**
   * The one question: may this caller decide `what` for this manager, now? For a refund, `amountCents`
   * is the amount they set: at or under the limit anyone in the team may, above it only a lead.
   */
  async may(actor: Actor, what: Decision, managerId: string, opts: { amountCents?: number } = {}): Promise<boolean> {
    if (actor.type !== "staff") return false;
    if (await this.isLead(actor, managerId)) return true;
    switch (what) {
      case "refund":
        return opts.amountCents !== undefined && opts.amountCents <= (await this.refundLimitCents(managerId));
      case "cancel_pay_job":
        return false;
    }
  }
}
