import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { detectLanguage } from "@stayfix/agents";
import type { Actor, DomainEvent } from "@stayfix/contracts";
import { ConversationsService } from "../domain/conversations.service.js";
import { DOMAIN_EVENT } from "../domain/event-bus.js";
import { MessageSchema } from "../entities/index.js";
import { GuestDelivery } from "./guest-delivery.js";
import { TranslationService } from "./translation.service.js";

const translator: Actor = { type: "agent", agentId: "translator" };

/**
 * Translations made when a line is stored or set, at most one model call each:
 * - a guest's message, Fixie's reply, or a colleague's line written in the guest's language, that its
 *   own words say is not English: its English for colleagues, kept on the message only (never in a cache);
 * - a rule line in the chat, and a new status line: delivered in the guest's language (GuestDelivery).
 * Team notes are never read here.
 */
@Injectable()
export class TranslationReaction {
  private readonly log = new Logger(TranslationReaction.name);

  constructor(
    private readonly em: EntityManager,
    private readonly translations: TranslationService,
    private readonly conversations: ConversationsService,
    private readonly delivery: GuestDelivery,
  ) {}

  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async handle(e: DomainEvent): Promise<void> {
    if (!this.translations.available) return;
    try {
      if (e.type === "message.received" && !e.internal) {
        // A rule line of any author (a move by a colleague, a building notice) goes out in the guest's language.
        await this.delivery.deliverMessage(e.messageId);
        if (e.role === "guest" || e.role === "agent" || e.role === "staff") await this.onMessage(e.messageId);
      }
      if (e.type === "case.guest_status_set" && !e.asWritten) await this.delivery.deliverStatus(e.caseId);
    } catch (err) {
      this.log.warn(`translation skipped: ${(err as Error).message}`);
    }
  }

  /** The English of one stored message for colleagues, when its own words are not English. Exported for tests. */
  async onMessage(messageId: string): Promise<void> {
    const m = await this.em.fork().findOne(MessageSchema, messageId);
    if (!m || m.audience !== "everyone" || m.textEn || m.ruleLine || !m.text.trim() || (m.role !== "guest" && m.role !== "agent" && m.role !== "staff")) return;
    // Per message: an English "Thanks" in a German conversation is English; words that say no language are left.
    const lang = detectLanguage(m.text).lang;
    if (!lang || lang === "en") return;
    const en = await this.translations.once(m.text, "en");
    if (en) await this.conversations.setTranslation(messageId, { lang, textEn: en }, translator);
  }
}
