import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, Logger } from "@nestjs/common";
import { createTavilyClient, type OutsideWorldPlace, type OutsideWorldPurpose, type OutsideWorldSearchLog, type TavilyClient } from "@stayfix/agents";
import type * as C from "@stayfix/contracts";
import { FIXIE_MEMBER } from "@stayfix/contracts";
import { currentSecret, guestDoorCode } from "../domain/access-codes.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { resolvedOf, UNIT_PLACE } from "../domain/places.js";
import { PersonSchema, ReservationSchema } from "../entities/index.js";
import { env } from "../env.js";

const PURPOSE_WORDS: Record<OutsideWorldPurpose, string> = {
  outage: "an outage",
  nearby_place: "a place nearby",
  opening_hours: "opening hours",
  service_availability: "an outside service",
};

/** A company's words ("Berlin", "Haustechnik") are ordinary search words: only its full name is private. */
const isCompany = (type: string, name: string) => type === "Technician" || /\b(gmbh|ag|kg|ug|ltd|llc|e\.?v\.?|inc)\b/i.test(name);

/**
 * Fixie's and the copilot's web search: the area of the stay's apartment (postcode and city, never the
 * street), the words that must never leave in a query, and each search as a team-only note with its sources.
 */
@Injectable()
export class OutsideWorldService {
  private readonly log = new Logger("OutsideWorld");
  readonly client: TavilyClient;

  constructor(
    private readonly em: EntityManager,
    private readonly conversations: ConversationsService,
  ) {
    this.client = createTavilyClient({ apiKey: env.test ? undefined : env.tavilyKey });
  }

  async place(reservationId: string, now = new Date()): Promise<OutsideWorldPlace | null> {
    const em = this.em.fork();
    const r = await em.findOne(ReservationSchema, reservationId, { populate: UNIT_PLACE });
    if (!r) return null;
    const unit = resolvedOf(r.unit);
    const address = unit.address;
    const city = address?.city ?? unit.city ?? r.unit.city;
    if (!city) return null;
    const [door, wifi] = await Promise.all([guestDoorCode(em, { id: r.id, unitId: r.unit.id }, now), currentSecret(em, r.unit.id, "wifi", now)]);
    const owner = (r.unit.owner as { name?: string } | null | undefined)?.name;
    const people = await em.find(PersonSchema, { type: { $in: ["Employee", "Technician", "Cleaner", "Owner"] } }, { fields: ["name", "type"] });
    const nameOf = (name: string) => [name, ...name.split(/\s+/)];
    const peopleNames = people.flatMap((p) => (isCompany(p.type, p.name) ? [p.name] : nameOf(p.name)));
    const guestNames = r.guest.fullName ? nameOf(r.guest.fullName) : [];
    const privateTerms = [...guestNames, owner, ...peopleNames, r.externalId, r.id, r.guest.email, r.guest.phone].filter((t): t is string => !!t && t.trim().length >= 3);
    const secrets = [door, wifi].filter((t): t is string => !!t);
    return {
      ...(address?.zipCode ? { postcode: address.zipCode } : {}),
      city,
      ...((address?.country ?? unit.country) ? { country: (address?.country ?? unit.country)! } : {}),
      privateTerms,
      secrets,
    };
  }

  /** One search as Fixie's team note: what was looked for, what it found, and the pages as sources. */
  async record(conversationId: string, entry: OutsideWorldSearchLog, actor: C.Actor): Promise<void> {
    const by = actor.type === "agent" && actor.agentId === "copilot" ? "for the copilot" : "";
    const what = `Looked up ${PURPOSE_WORDS[entry.purpose]} on the web${by ? ` ${by}` : ""}`;
    const text = entry.ok
      ? `${what}: "${entry.query}". ${entry.answer ?? (entry.sources.length ? "No summary; see the sources." : "Nothing found.")}${entry.flagged ? " A page held text addressed to an AI; it was removed." : ""}`
      : entry.error === "private_data"
        ? `${what}, but the search was not sent: it held personal data.`
        : `${what}: "${entry.query}", but the search failed (${entry.error ?? "unknown"}).`;
    const parts: C.MessagePart[] = entry.sources.map((s) => ({ type: "web", title: s.title, url: s.url, fetchedAt: s.fetchedAt }));
    this.log.log(`${entry.purpose} search ${entry.ok ? `ok, ${entry.sources.length} sources` : `not done: ${entry.error}`}`);
    await this.conversations.post(conversationId, { role: "agent", text, audience: "team", author: FIXIE_MEMBER, ...(parts.length ? { parts } : {}) }, actor);
  }
}
