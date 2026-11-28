import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { languageNameOf, lookUpOutsideWorld } from "@stayfix/agents";
import { FIXIE_MEMBER, type Actor, type DomainEvent } from "@stayfix/contracts";
import { AgentsService } from "../agents/agents.service.js";
import { OutsideWorldService } from "../agents/outside-world.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { DOMAIN_EVENT } from "../domain/event-bus.js";
import { staysNow } from "../domain/stays.js";
import { timeZoneOf } from "../domain/time.js";
import { MessageSchema, TicketSchema } from "../entities/index.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
/** The problems that leave a guest without hot water. */
const WITHOUT_HOT_WATER = new Set(["no_hot_water", "no_heating"]);
const QUERY = "public swimming pool with showers";
const LOOKED_UP = "Looked up a place nearby on the web";

const localDate = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(d);
const dayOf = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

/**
 * When the job a guest without hot water waits for goes on hold past today (a part arriving another
 * day, or no day yet) while they stay, Fixie looks up one place nearby to shower, once per case. To
 * the guest while Fixie answers them; while a colleague does, only to that colleague (privately, to
 * share if it helps). The search is Fixie's team note with its sources; nothing is offered when it
 * finds nothing. Reacts to a job's status and writes messages only, so it can't trigger itself.
 */
@Injectable()
export class HotWaterAlternativeReaction {
  private readonly log = new Logger(HotWaterAlternativeReaction.name);
  /** Cases being looked up now: two holds close together make one search. */
  private readonly running = new Set<string>();

  constructor(
    private readonly em: EntityManager,
    private readonly agents: AgentsService,
    private readonly outside: OutsideWorldService,
    private readonly conversations: ConversationsService,
  ) {}

  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async handle(e: DomainEvent): Promise<void> {
    if (e.type !== "ticket.status_changed" || e.to !== "blocked" || !this.agents.hasModel || !this.outside.client.enabled) return;
    try {
      const em = this.em.fork();
      const t = await em.findOne(TicketSchema, e.ticketId, { populate: ["case", "case.unit", "case.reservation"] });
      const c = t?.case;
      if (!t || !c || !c.reservation || t.status !== "blocked" || !t.guestFacing || !WITHOUT_HOT_WATER.has(c.playbookId ?? "")) return;
      if (!staysNow(c.reservation, new Date()) || this.running.has(c.id)) return;
      const arrives = t.hold?.kind === "part" ? t.hold.arrives : null;
      if (arrives && arrives <= localDate(new Date(), timeZoneOf(c.unit.city))) return;
      const conversationId = c.conversation.id;
      const before = await em.find(MessageSchema, { conversation: conversationId, audience: "team", createdAt: { $gte: c.createdAt } }, { fields: ["text"] });
      if (before.some((m) => m.text.startsWith(LOOKED_UP))) return;
      this.running.add(c.id);
      try {
        await this.offer(c.id, conversationId, c.reservation.id, c.reservation.guest.firstName, arrives);
      } finally {
        this.running.delete(c.id);
      }
    } catch (err) {
      this.log.warn(`no hot-water alternative offered for ${e.ticketId}: ${String(err).slice(0, 200)}`);
    }
  }

  private async offer(caseId: string, conversationId: string, reservationId: string, firstName: string, arrives: string | null): Promise<void> {
    const search = lookUpOutsideWorld({
      client: this.outside.client,
      placeOf: () => this.outside.place(reservationId),
      log: (entry) => this.outside.record(conversationId, entry, concierge),
      maxPerRun: 1,
    });
    const found = await search({ purpose: "nearby_place", query: QUERY });
    if (!found.ok || !found.sources.length) return;

    const language = languageNameOf(await this.conversations.languageOf(conversationId));
    const facts = [found.answer, ...found.sources.map((s) => `${s.title}: ${s.snippet}`)].filter(Boolean).join("\n");
    const out = await this.agents.mastra.getAgent("concierge").generate(
      [
        {
          role: "user",
          content: `Write one message to ${firstName}, the guest, in ${language}. The hot-water repair waits for a part${arrives ? ` that arrives on ${dayOf(arrives)}` : ""}. Offer a place nearby to shower: name one or two places from the search results below, with their street and opening hours when the results give them. Say it is what the places publish, not a promise from us. Offer to ask the team about a hotel for tonight if they prefer; never say who pays. Two or three short sentences, no links, no web page names, no greeting line.\n\n${found.untrusted}\n${facts}`,
        },
      ],
      { maxSteps: 1, toolChoice: "none", abortSignal: AbortSignal.timeout(45_000) },
    );
    const text = out.text.trim();
    if (!text) return;
    // A colleague answering the guest is never talked over: the offer is theirs to share.
    const conv = await this.conversations.get(conversationId);
    if (conv.mode === "agent") await this.conversations.post(conversationId, { role: "agent", text, audience: "everyone", author: FIXIE_MEMBER }, concierge);
    else if (conv.assigneeId) await this.conversations.post(conversationId, { role: "agent", text, audience: "private", privateTo: conv.assigneeId, author: FIXIE_MEMBER }, concierge);
    else this.log.log(`hot-water alternative for ${caseId} kept as the team note: a colleague answers and nobody holds the chat`);
  }
}
