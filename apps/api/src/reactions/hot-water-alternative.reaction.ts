import { EntityManager } from "@mikro-orm/postgresql";
import { LockMode } from "@mikro-orm/core";
import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { languageNameOf, lookUpOutsideWorld, truthful } from "@stayfix/agents";
import { FIXIE_MEMBER, type Actor, type DomainEvent } from "@stayfix/contracts";
import { AgentsService } from "../agents/agents.service.js";
import { OutsideWorldService } from "../agents/outside-world.service.js";
import { turnOptions } from "../agents/turn-options.js";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { DOMAIN_EVENT, EventBus } from "../domain/event-bus.js";
import { staysNow } from "../domain/stays.js";
import { timeZoneOf } from "../domain/time.js";
import { CaseSchema, ConversationSchema, MessageSchema, TicketSchema } from "../entities/index.js";
import { env } from "../env.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
/** The problems that leave a guest without hot water. */
const WITHOUT_HOT_WATER = new Set(["no_hot_water", "no_heating"]);
const QUERY = "public swimming pool with showers";
/** Fixie's team note that claims the case's one offer; a second note releases it when no offer could be made. */
const CLAIM = "Fixie is looking up a place nearby to shower while the part is on its way.";
const NOTHING = "Fixie looked for a place nearby to shower but had nothing to offer.";

const localDate = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(d);
const dayOf = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

/**
 * When the job a guest without hot water waits for goes on hold for a part arriving after today (or
 * with no day yet) while they stay, Fixie looks up one place nearby to shower, once per case. To the
 * guest while Fixie answers them (checked like every reply of Fixie's); while a colleague does, only
 * to that colleague, privately, to share if it helps. The claim is a team note written under the
 * case's lock, so two holds make one search; when nothing could be offered a second note says so and a later hold may try again. Off
 * when the concierge runs on rules. Reacts to a job's status and writes messages only, so it can't
 * trigger itself.
 */
@Injectable()
export class HotWaterAlternativeReaction {
  private readonly log = new Logger(HotWaterAlternativeReaction.name);

  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
    private readonly agents: AgentsService,
    private readonly outside: OutsideWorldService,
    private readonly conversations: ConversationsService,
    private readonly workflow: CaseWorkflowService,
  ) {}

  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async handle(e: DomainEvent): Promise<void> {
    if (e.type !== "ticket.status_changed" || e.to !== "blocked" || env.concierge === "rules" || !this.agents.hasModel || !this.outside.client.enabled) return;
    try {
      const em = this.em.fork();
      const t = await em.findOne(TicketSchema, e.ticketId, { populate: ["case", "case.unit", "case.reservation"] });
      const c = t?.case;
      if (!t || !c || !c.reservation || t.status !== "blocked" || !t.guestFacing || !WITHOUT_HOT_WATER.has(c.playbookId ?? "")) return;
      if (t.hold?.kind !== "part" || !staysNow(c.reservation, new Date())) return;
      const arrives = t.hold.arrives;
      if (arrives && arrives <= localDate(new Date(), timeZoneOf(c.unit.city))) return;
      const claim = await this.claim(c.id);
      if (!claim) return;
      const offered = await this.offer(c.id, c.conversation.id, c.reservation.id, c.reservation.guest.firstName, arrives).catch((err: unknown) => {
        this.log.warn(`no hot-water alternative offered for ${c.id}: ${String(err).slice(0, 200)}`);
        return false;
      });
      if (!offered) await this.conversations.post(c.conversation.id, { role: "agent", text: NOTHING, audience: "team", author: FIXIE_MEMBER }, concierge);
    } catch (err) {
      this.log.warn(`no hot-water alternative offered for ${e.ticketId}: ${String(err).slice(0, 200)}`);
    }
  }

  /** The case's one offer, claimed under its lock: false when it is taken. */
  private async claim(caseId: string): Promise<boolean> {
    return this.bus.run(async (uow) => {
      const c = await uow.em.findOneOrFail(CaseSchema, caseId, { lockMode: LockMode.PESSIMISTIC_WRITE });
      // This case's claims, less those that ended with nothing to offer: one still standing holds it.
      // Only Fixie's own notes count: a colleague who types the same words claims or releases nothing.
      const since = { conversation: c.conversation.id, audience: "team" as const, role: "agent" as const, author: { id: FIXIE_MEMBER.id }, createdAt: { $gte: c.createdAt } };
      const claimed = await uow.em.count(MessageSchema, { ...since, text: CLAIM });
      const released = await uow.em.count(MessageSchema, { ...since, text: NOTHING });
      if (claimed > released) return false;
      await this.conversations.post(c.conversation.id, { role: "agent", text: CLAIM, audience: "team", author: FIXIE_MEMBER }, concierge, uow);
      return true;
    });
  }

  private async offer(caseId: string, conversationId: string, reservationId: string, firstName: string, arrives: string | null): Promise<boolean> {
    const search = lookUpOutsideWorld({
      client: this.outside.client,
      placeOf: () => this.outside.place(reservationId),
      log: (entry) => this.outside.record(conversationId, entry, concierge),
      maxPerRun: 1,
    });
    const found = await search({ purpose: "nearby_place", query: QUERY });
    if (!found.ok || !found.sources.length) return false;

    const language = languageNameOf(await this.conversations.languageOf(conversationId));
    const facts = [found.answer, ...found.sources.map((s) => `${s.title}: ${s.snippet}`)].filter(Boolean).join("\n");
    const out = await this.agents.mastra.getAgent("concierge").generate(
      [
        {
          role: "user",
          content: `Write one message to ${firstName}, the guest, in ${language}. The hot-water repair waits for a part${arrives ? ` that arrives on ${dayOf(arrives)}` : ""}. Offer a place nearby to shower: name one or two places from the search results below, with their street and opening hours when the results give them. Say it is what the places publish, not a promise from us. Offer to ask the team about a hotel for tonight if they prefer; never say who pays. Two or three short sentences, no links, no web page names, no greeting line.\n\n${found.untrusted}\n${facts}`,
        },
      ],
      { maxSteps: 1, toolChoice: "none", abortSignal: AbortSignal.timeout(45_000), ...turnOptions() },
    );
    // The same net as every reply of Fixie's: no "the technician comes Monday" it cannot know.
    const text = truthful(out.text.trim(), await this.workflow.guestCaseView(caseId)).text;
    if (!text) return false;
    // Decided and posted under the conversation's lock: a colleague who took it meanwhile is never talked over.
    return this.bus.run(async (uow) => {
      const conv = await uow.em.findOneOrFail(ConversationSchema, conversationId, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (conv.mode === "agent") {
        await this.conversations.post(conversationId, { role: "agent", text, audience: "everyone", author: FIXIE_MEMBER }, concierge, uow);
        return true;
      }
      const holder = (await this.conversations.get(conversationId, uow)).assigneeId;
      if (!holder) return false;
      await this.conversations.post(conversationId, { role: "agent", text, audience: "private", privateTo: holder, author: FIXIE_MEMBER }, concierge, uow);
      return true;
    });
  }
}
