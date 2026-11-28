import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, Logger, Optional } from "@nestjs/common";
import { Subject } from "rxjs";
import { detectLanguage } from "@stayfix/agents";
import { GUEST_APP_LANGUAGES, type GuestCaseView, type GuestMessage, type Message } from "@stayfix/contracts";
import { isDanger } from "@stayfix/playbook";
import { CaseWorkflowService, statusValuesOf } from "../domain/case-workflow.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { CaseSchema, MessageSchema } from "../entities/index.js";
import { DELIVERY_TIMEOUT_MS, TranslationService } from "./translation.service.js";

/** The rules' lines go out in the languages the guest app speaks; everyone else reads them in English. */
export const deliversIn = (lang: string): boolean => lang !== "en" && (GUEST_APP_LANGUAGES as readonly string[]).includes(lang);

/**
 * What the rules say to the guest, in the guest's language:
 * - a rule line in the chat (an update, "Are you inside now?", the move's message) is fixed when it is
 *   said: translated when it is posted, within about 6 seconds, and the delivered text is stored with
 *   the message beside the English original; a line that went out in English stays English. Every
 *   value the system filled in (a time, a name, the new address, a code) is masked: the
 *   translated sentence is a fixed one, cached and warmed, and the values come back byte for byte;
 * - the status line (and its confirm answers) is the case's current state: translated when it is set
 *   (fixed sentences, kept in the translation cache); when the translation arrives after the wait,
 *   the guest's case view moves to it (`late$`).
 * After a wait has run out nobody waits for 20 seconds (`TranslationService.fixed`). Papers (a stay
 * confirmation, a refund letter, a building notice) are never translated: a person approved that text.
 * Reading (the snapshot, the stream, the session) never calls a model: a message shows its stored
 * text, a status line its cached translation or the English. A line marked "as written" (safety
 * instructions, a status line a person wrote) is never translated. Fixie's own replies and
 * colleagues' words are never touched.
 */
@Injectable()
export class GuestDelivery {
  private readonly log = new Logger(GuestDelivery.name);
  private readonly running = new Map<string, Promise<void>>();
  /** A case whose status line's translation arrived after the wait: the guest's view follows. */
  readonly late$ = new Subject<string>();

  constructor(
    private readonly em: EntityManager,
    private readonly translator: TranslationService,
    private readonly conversations: ConversationsService,
    /** The guest's view, for the confirm question actually asked. */
    @Optional() private readonly workflow?: CaseWorkflowService,
  ) {}

  /** How long a guest waits for a rule line's translation (tests shorten it). */
  waitMs = DELIVERY_TIMEOUT_MS;

  /** No translations (a test without a model): the stored text as it is. */
  static none(em: EntityManager, conversations: ConversationsService) {
    const nothing = async () => null;
    const translator = { available: false, peek: nothing, fixed: nothing, once: nothing, pending: () => undefined } as unknown as TranslationService;
    return new GuestDelivery(em, translator, conversations);
  }

  /** A message as the guest receives it: what they were shown, no colleague's English. Never a model. */
  message(m: Message): GuestMessage {
    // The event that caused it is team bookkeeping: never the guest's; nor the files Fixie quoted (team only).
    const { textEn: _en, lang: _l, guestText, ruleLine: _r, asWritten: _a, cause: _c, roundAt: _ra, seq: _sq, sources: _s, privateTo: _p, ...rest } = m;
    return { ...rest, text: guestText ?? m.text };
  }

  /**
   * The case as the guest sees it: the status line in their language when already translated. The
   * confirm answers only in a language the guest reads: untranslated, they are left out and the app
   * shows its own yes and no (the chip is an id). Never waits for a model.
   */
  async caseView(v: GuestCaseView, lang: string): Promise<GuestCaseView> {
    if (!deliversIn(lang)) return v;
    const known = async (text: string, opts: { context?: string; values?: string[] } = {}) => (detectLanguage(text).lang === lang ? text : await this.translator.peek(text, lang, opts));
    // The values come with the view (one read): a line and its values can never be of two states.
    const values = statusValuesOf.get(v) ?? [];
    const translated = v.guestStatus && !v.guestStatusAsWritten ? await known(v.guestStatus, { values }) : null;
    // Not translated yet (a cold cache, a line stored before): asked for now, in the background; the next read shows it.
    if (v.guestStatus && !v.guestStatusAsWritten && !translated) void this.translator.fixed(v.guestStatus, lang, { values }).catch(() => null);
    const guestStatus = translated ?? v.guestStatus;
    // A danger case's answers are hand-written in the guest's language: as they are.
    if (isDanger(v.playbookId)) return { ...v, guestStatus };
    const { confirmReplies: english, ...rest } = v;
    // The answers are translated with the question they answer, as it was asked ("Yes, I'm in": inside, not taking part).
    const context = v.stage === "confirm" ? (v.guestStatus ?? undefined) : undefined;
    const replies = english ? await Promise.all(english.map((x) => known(x, { context }))) : [];
    // The answers too, once the question reads in the guest's language: the next read offers them.
    if (english && !v.guestStatusAsWritten) english.forEach((x, i) => !replies[i] && void this.translator.fixed(x, lang, { context }).catch(() => null));
    const confirmReplies = replies.length === 2 && replies.every((x) => x !== null) ? (replies as [string, string]) : undefined;
    return { ...rest, guestStatus, ...(confirmReplies ? { confirmReplies } : {}) };
  }

  /** Fix what the guest is shown for a rule line just posted (once; both the reaction and the stream ask). */
  deliverMessage(messageId: string): Promise<void> {
    return this.once(`m:${messageId}`, async () => {
      const m = await this.em.fork().findOne(MessageSchema, messageId);
      if (!m || m.audience !== "everyone" || !m.ruleLine || m.asWritten || m.guestText) return;
      const lang = await this.conversations.languageOf(m.conversation.id);
      if (!deliversIn(lang) || detectLanguage(m.text).lang === lang) return;
      // The values filled in (the move's address and codes, a time) are masked: a fixed sentence.
      const out = await this.translator.fixed(m.text, lang, { waitMs: this.waitMs, values: m.filledValues ?? [] });
      this.log.debug(`rule line ${messageId} to ${lang}: ${out ? "translated" : "kept in English"}`);
      if (out) await this.conversations.setGuestText(messageId, out);
    });
  }

  /** Translate a status line just set, and its confirm answers, into the guest's language (cached). */
  async deliverStatus(caseId: string): Promise<void> {
    // No dedupe by case here: each line is its own sentence (TranslationService shares a call per sentence).
    if (!this.translator.available) return;
    try {
      const c = await this.em.fork().findOne(CaseSchema, caseId);
      if (!c?.reservation || !c.guestStatus || c.guestStatusAsWritten) return;
      const lang = await this.conversations.languageOf(c.conversation.id);
      if (!deliversIn(lang)) return;
      // The confirm answers when the line asks them, with that question as asked (a hand-added job's by role).
      const view = this.workflow ? await this.workflow.guestCaseView(caseId) : null;
      const answers = view?.stage === "confirm" && view.confirmReplies ? view.confirmReplies.map((text) => ({ text, context: c.guestStatus! })) : [];
      const lines: { text: string; context?: string; values?: string[] }[] = [{ text: c.guestStatus, values: c.guestStatusValues ?? [] }, ...answers].filter((x) => detectLanguage(x.text).lang !== lang);
      const out = await Promise.all(lines.map((x) => this.translator.fixed(x.text, lang, { waitMs: this.waitMs, context: x.context, values: x.values })));
      // A translation still running: when it arrives, the guest's view moves to it.
      const running = lines.filter((_, i) => out[i] === null).map((x) => this.translator.pending(x.text, lang, x)).filter((p): p is Promise<string | null> => !!p);
      if (running.length) void Promise.all(running).then((done) => done.some((x) => x !== null) && this.late$.next(caseId));
    } catch (err) {
      this.log.warn(`status line not delivered: ${(err as Error).message}`);
    }
  }

  private once(key: string, work: () => Promise<void>): Promise<void> {
    if (!this.translator.available) return Promise.resolve();
    const hit = this.running.get(key);
    if (hit) return hit;
    const p = work()
      .catch((err) => this.log.warn(`delivery skipped: ${(err as Error).message}`))
      .finally(() => setTimeout(() => this.running.delete(key), 1000));
    this.running.set(key, p);
    return p;
  }
}
