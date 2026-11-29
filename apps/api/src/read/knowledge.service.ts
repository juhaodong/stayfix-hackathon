import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable } from "@nestjs/common";
import type { KnowledgeHit, MailHit } from "@stayfix/agents";
import { EmailSchema, KnowledgeEntrySchema, KnowledgeRevisionSchema, ReservationSchema, UnitSchema, type Building, type Property, type Unit } from "../entities/index.js";
import { allSecrets } from "../domain/access-codes.js";
import { unitWhere } from "../domain/places.js";
import { maskSecrets } from "../domain/mask.js";

/**
 * Knowledge the team wrote (`knowledge_entry` and its revisions, linked to a unit, property or city)
 * and the shared mailbox, as the agents and the console read them. Ranked by how many of the question's
 * words the latest revision has; without words, the newest entries of the place. Codes are masked.
 */
/** Entries with one of these tags are about owners or past guests: the team's, never the concierge's. */
const TEAM_ONLY_TAGS = new Set(["owner", "history", "internal"]);

@Injectable()
export class KnowledgeService {
  constructor(private readonly em: EntityManager) {}

  /** The place ids an apartment's knowledge hangs on: the unit, its property and its city. */
  private placesOf(u: Unit): { id: string; layer: string }[] {
    const b = u.building as Building;
    const p = b?.property as Property | undefined;
    return [{ id: u.id, layer: "unit" }, ...(p ? [{ id: p.id, layer: "property" }, { id: (p.city as { id: string }).id, layer: "city" }] : [])];
  }

  /** For the concierge: published, marked for the automatic replies, about this stay's apartment, none about owners or past guests. */
  async forStay(reservationId: string, question: string, limit = 3): Promise<KnowledgeHit[]> {
    const r = await this.em.fork().findOne(ReservationSchema, reservationId, { populate: ["unit", "unit.building"] });
    if (!r) return [];
    return this.find(question, this.placesOf(r.unit), { guestSafe: true, limit });
  }

  /**
   * For colleagues: every entry, or those about one apartment (by its reference or name). `managers` set
   * (a partner's person): only entries about those managers' apartments, their properties and cities.
   */
  async search(input: { question: string; apartment?: string }, limit = 5, managers?: readonly string[]): Promise<KnowledgeHit[]> {
    const em = this.em.fork();
    let places: { id: string; layer: string }[] | null = null;
    if (input.apartment) {
      const u = (await em.findOne(UnitSchema, unitWhere(input.apartment), { populate: ["building"] })) ?? (await em.findOne(UnitSchema, { name: { $ilike: `%${input.apartment}%` } }, { populate: ["building"] }));
      if (u) places = this.placesOf(u);
    }
    const allowed = managers ? (await em.find(UnitSchema, { manager: { $in: [...managers] } }, { populate: ["building"] })).flatMap((u) => this.placesOf(u).map((p) => p.id)) : null;
    return this.find(input.question, places, { guestSafe: false, limit, allowed });
  }

  private async find(question: string, places: { id: string; layer: string }[] | null, opts: { guestSafe: boolean; limit: number; allowed?: string[] | null }): Promise<KnowledgeHit[]> {
    const em = this.em.fork();
    if (opts.allowed && !opts.allowed.length) return [];
    const about = [...(places ? [{ placeIds: { $overlap: places.map((p) => p.id) } }] : []), ...(opts.allowed ? [{ placeIds: { $overlap: [...new Set(opts.allowed)] } }] : [])];
    const entries = await em.find(KnowledgeEntrySchema, {
      ...(opts.guestSafe ? { status: "published", aiEligible: true } : {}),
      ...(about.length ? { $and: about } : {}),
    });
    if (!entries.length) return [];
    const revisions = await em.find(KnowledgeRevisionSchema, { $or: entries.map((e) => ({ entry: e.id, revision: e.latestRevision })) }, { orderBy: { createdAt: "desc" } });
    const latest = opts.guestSafe ? revisions.filter((r) => !r.tags.some((t) => TEAM_ONLY_TAGS.has(t))) : revisions;
    const words = question.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [];
    const score = (t: string) => words.reduce((n, w) => n + (t.toLowerCase().includes(w) ? 1 : 0), 0);
    const ranked = latest.map((r) => ({ r, s: score(`${r.title} ${r.tags.join(" ")} ${r.bodyMarkdown}`) })).sort((a, b) => b.s - a.s || b.r.createdAt.getTime() - a.r.createdAt.getTime());
    const secrets = await allSecrets(em);
    const layerOf = (entryId: string) => {
      const e = entries.find((x) => x.id === entryId)!;
      return places?.find((p) => e.placeIds.includes(p.id))?.layer ?? e.links[0]?.resourceType ?? "city";
    };
    return ranked
      .filter((x) => x.s > 0 || !words.length)
      .slice(0, opts.limit)
      .map(({ r }) => ({ id: r.entry.id, title: r.title, text: maskSecrets(r.bodyMarkdown, secrets), about: layerOf(r.entry.id), writtenAt: r.createdAt.toISOString() }));
  }

  /** The shared mailbox by words, newest first. A mail names no manager: none for a partner's person (`managers` set). */
  async mail(input: { question: string }, limit = 5, managers?: readonly string[]): Promise<MailHit[]> {
    if (managers) return [];
    const em = this.em.fork();
    const rows = await em.find(EmailSchema, {}, { orderBy: { receivedAt: "desc" } });
    const words = input.question.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [];
    const secrets = await allSecrets(em);
    return rows
      .map((m) => ({ m, s: words.reduce((n, w) => n + (`${m.subject} ${m.body} ${m.fromName}`.toLowerCase().includes(w) ? 1 : 0), 0) }))
      .filter((x) => x.s > 0 || !words.length)
      .sort((a, b) => b.s - a.s)
      .slice(0, limit)
      .map(({ m }) => ({ id: m.id, receivedAt: m.receivedAt.toISOString(), from: `${m.fromName} <${m.fromEmail}>`, subject: m.subject, body: maskSecrets(m.body, secrets) }));
  }
}
