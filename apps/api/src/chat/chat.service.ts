import { turnEnded, turnStarted } from "./turns.js";
import { VisitsService, type VisitAction } from "../domain/visits/visits.service.js";
import { Injectable, Logger, Optional } from "@nestjs/common";
import { turnOptions } from "../agents/turn-options.js";
import { OnEvent } from "@nestjs/event-emitter";
import { toAISdkStream } from "@mastra/ai-sdk";
import {
  CHIP_MEANING,
  CONCIERGE_ACTIVITY,
  classify,
  conversationContext,
  clearLanguageOf,
  followedRules,
  guestWordsForCase,
  guestLanguage,
  intakeState,
  languageName,
  SentenceGate,
  TruthNet,
  type Lang,
  type ConversationScope,
} from "@stayfix/agents";
import { FIXIE_MEMBER, GuestChip, type Actor, type DomainEvent, type GuestCaseView, type GuestSafeContext, type Message } from "@stayfix/contracts";
import type * as C from "@stayfix/contracts";
import { asksAfterAnswer, asksForMoney, dangerBySignals, getPlaybook, healthAtRisk, healthRule, matchedWords, playbooks, stepsApplyBehind, WORDING } from "@stayfix/playbook";
import { createUIMessageStream, type ModelMessage, type UIMessageChunk, type UIMessageStreamWriter } from "ai";
import { AgentsService } from "../agents/agents.service.js";
import type { DangerReply } from "../domain/case-workflow.service.js";
import { withLocalTimes, withPlainNow } from "../agents/local-times.js";
import { RefundsService } from "../domain/refunds.service.js";
import { CasesService } from "../domain/cases.service.js";
import { ConversationsService, type Photo } from "../domain/conversations.service.js";
import { DOMAIN_EVENT } from "../domain/event-bus.js";
import { newId } from "../domain/ids.js";
import { env } from "../env.js";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { StreamService } from "../stream/stream.service.js";

const guest: Actor = { type: "guest" };
const concierge: Actor = { type: "agent", agentId: "concierge" };
/** A turn that takes longer than this is cut; the guest gets the apology, staff get a note. */
const TURN_TIMEOUT_MS = 90_000;
const APOLOGY = "Sorry, something went wrong on our side. A colleague will look at your message.";
const MAX_PHOTOS_TO_MODEL = 4;
/** Why a turn in flight was stopped: a danger came in. */
const DANGER_STOP = "danger";
/** A burst of guest messages counts as one when the guest has not written for this long. */
const SETTLE_MS = 900;
const SETTLE_MAX_MS = 3_000;
/** A message this long after the guest's one before is a new start: no settle. */
const LONELY_AFTER_MS = 5_000;
/** At start-up, guest messages left unread this recently get their round. */
const CATCH_UP_MS = 15 * 60_000;
/** Fixie cannot answer (no model, the model failed before a word, the message could not be checked): the team takes the chat. */
const UNAVAILABLE = {
  en: "Sorry, I can't answer right now. A colleague will reply here. In an emergency, call 112.",
  de: "Entschuldigung, ich kann gerade nicht antworten. Jemand aus unserem Team meldet sich hier. Im Notfall rufen Sie die 112 an.",
  fr: "Désolé, je ne peux pas répondre pour le moment. Un membre de notre équipe vous répondra ici. En cas d'urgence, appelez le 112.",
  es: "Lo siento, ahora mismo no puedo responder. Alguien de nuestro equipo le contestará aquí. En caso de emergencia, llame al 112.",
  it: "Mi dispiace, al momento non posso rispondere. Qualcuno del nostro team Le risponderà qui. In caso di emergenza, chiami il 112.",
};
const unavailableIn = (lang: string | null | undefined) => UNAVAILABLE[(lang ?? "en") as keyof typeof UNAVAILABLE] ?? UNAVAILABLE.en;

/**
 * Data parts the guest app understands, besides the agent's text. The stored ids let the app
 * swap its optimistic copies for the stored messages it also gets on the guest stream.
 * `data-activity` is transient: what the concierge is doing right now, in plain words.
 */
export type ChatDataPart =
  | { type: "data-guest-stored"; data: { messageId: string } }
  | { type: "data-agent-stored"; data: { messageId: string } }
  | { type: "data-handoff"; data: { mode: string } }
  /** Drop the reply in flight: a danger came in, the rule's stored messages are the answer. */
  | { type: "data-drop-reply"; data: Record<string, never> }
  | { type: "data-activity"; data: { label: string }; transient: true }
  /** This message carries no answer: it was read with the message `roundOf`, whose round answers it. */
  | { type: "data-answered-with"; data: { roundOf: string; ended: RoundEnd } };

/** How a round ended: its answer stored, a person took over, or no answer (an apology). */
export type RoundEnd = "answered" | "handed_over" | "no_answer";

/**
 * The history a round's model reads: the stored order, with each guest message placed by the
 * round that read it: right before that round's reply, or, when the round stored no reply (a take-over,
 * no answer), right after the point where it read them (`roundAt`, the conversation's highest `seq`
 * then). Never before a reply of Fixie's that did not read it. Then the messages this round read.
 * Colleagues' messages and updates keep their stored place. A guest message no round has read yet is
 * left out, except in a conversation from before rounds were recorded, where messages older than this
 * process (or all, while no request is storing one) keep their place.
 */
export function roundHistory(all: Message[], round: string, opts: { storing?: boolean; startedAt?: string } = {}): Message[] {
  const replies = new Set(all.flatMap((m) => (m.role === "agent" && m.round ? [m.round] : [])));
  const firstRound = all.find((m) => m.round)?.createdAt;
  const readIn = new Map<string, Message[]>();
  for (const m of all) if (m.role === "guest" && m.round) readIn.set(m.round, [...(readIn.get(m.round) ?? []), m]);
  // Rounds that stored no reply: their messages go right after where they were read.
  const anchored = [...readIn.entries()]
    .filter(([r]) => r !== round && !replies.has(r))
    // Where the round read them; a message marked read without that place stands where it was stored.
    .map(([, msgs]) => ({ at: Math.min(...msgs.map((m) => m.roundAt ?? m.seq ?? Number.POSITIVE_INFINITY)), msgs }))
    .sort((a, b) => a.at - b.at);
  const out: Message[] = [];
  const flush = (seq: number) => {
    while (anchored.length && anchored[0]!.at < seq) out.push(...anchored.shift()!.msgs);
  };
  for (const m of all) {
    if (m.seq != null) flush(m.seq);
    if (m.role === "guest") {
      if (m.round) continue;
      // Not read by any round: waiting for one (left out), or from before rounds were recorded.
      const legacy = firstRound ? m.createdAt < firstRound : !opts.storing || (!!opts.startedAt && m.createdAt < opts.startedAt);
      if (legacy) out.push(m);
      continue;
    }
    if (m.role === "agent" && m.round && m.round !== round) out.push(...(readIn.get(m.round) ?? []));
    out.push(m);
  }
  flush(Number.POSITIVE_INFINITY);
  return [...out, ...(readIn.get(round) ?? [])];
}

/**
 * One guest turn: store the guest's message, run the concierge on the conversation's history
 * with the stay and case as context, stream its reply (text only, never tool traffic), store the
 * full reply. Turns of one conversation run one after another.
 */
/** A tap on one of the two answers to "is it fixed?" (whatever its state; judged under the case's lock when applied). */
const isConfirmChip = (chip: string | null | undefined): chip is "confirm_yes" | "confirm_no" => chip === "confirm_yes" || chip === "confirm_no";
/**
 * A numbered list in a reply: a line that starts "1." / "1)" / "1:", "①", "1️⃣", or "Step 1" in the guest app's languages ("Schritt 1", "Étape 1", "Paso 1", "Passo 1").
 */
export const NUMBERED_LIST = /^\s*(?:\*\*)?(?:1[.):](?!\d)|①|1\uFE0F?\u20E3|(?:step|schritt|étape|etape|paso|passo)\s*1\b)/imu;

@Injectable()
export class ChatService {
  private readonly log = new Logger(ChatService.name);
  private readonly queues = new Map<string, Promise<unknown>>();
  /** Guest messages said on a call (their round skips the burst wait). */
  private readonly phoneTurns = new Set<string>();
  /** The turn in flight per conversation, so a takeover can stop it. */
  private readonly inFlight = new Map<string, AbortController>();
  /**
   * How long the guest must have been quiet before a round reads what waits (at most `settleMaxMs`).
   * Off under tests unless a test sets it; the turn's time limit likewise.
   */
  settleMs = env.test ? 0 : SETTLE_MS;
  settleMaxMs = SETTLE_MAX_MS;
  turnTimeoutMs = TURN_TIMEOUT_MS;
  /** Tests: wait for this instead of the clock while a round settles (a gate the test opens). */
  settleWait?: (conversationId: string) => Promise<void>;
  /** Guest messages stored and not read by a round yet, per conversation. */
  private readonly unread = new Map<string, Set<string>>();
  /** A message read by another message's round, by id: that round's message. Used once, by its own round. */
  private readonly readBy = new Map<string, string>();
  /** Requests still storing a guest message, per conversation: until it is unread, no round may take it. */
  private readonly storing = new Map<string, number>();
  /** When this process started, and the conversations whose first round since then caught up. */
  private readonly startedAt = new Date().toISOString();
  private readonly caughtUp = new Set<string>();
  /** How a round ended, by its first message's id, for the streams of the messages it read. In flight only. */
  private readonly ended = new Map<string, Map<string, RoundEnd>>();
  /**
   * Taps on "Yes" / "No" to "is it fixed?" the api was no longer offering when they arrived (an old
   * screen, a resend from the outbox), by message id, until their round answers them:
   * stored as words, never applied, answered "We noted your answer already. …". In process only.
   */
  private readonly staleTaps = new Map<string, "yes" | "no">();
  /** A visit's quick reply the guest tapped, by message: answered by rule, like "is it fixed?". */
  private readonly visitTaps = new Map<string, VisitAction>();
  /** A first message after this long without the guest writing starts at once, without the settle. */
  lonelyAfterMs = LONELY_AFTER_MS;

  constructor(
    private readonly agents: AgentsService,
    private readonly conversations: ConversationsService,
    @Optional() private readonly streams?: StreamService,
    @Optional() private readonly workflow?: CaseWorkflowService,
    @Optional() private readonly cases?: CasesService,
    @Optional() private readonly refunds?: RefundsService,
    @Optional() private readonly visits?: VisitsService,
  ) {}

  /**
   * `chip`: the quick reply the guest tapped. Trusted only if it is one the api offers in
   * this conversation now; then it is stored with the message (whose text is what the guest saw), and
   * the concierge reads its meaning, not its words.
   */
  turn(conversationId: string, text: string, photos: Photo[] = [], chip?: string, call?: { callId: string }, reply?: string): ReadableStream<UIMessageChunk> {
    return createUIMessageStream({
      execute: async ({ writer }) => {
        // A danger is read from the words first, before any database call: when the database is
        // down, the guest still gets the playbook's safety text instead of the apology.
        const reported = text.trim() ? dangerBySignals(text) : null;
        let tapped: GuestChip | undefined;
        // Counted while it is being stored: until it is in `unread`, no round may take it for read.
        this.storing.set(conversationId, (this.storing.get(conversationId) ?? 0) + 1);
        let said: Message;
        try {
          try {
            tapped = chip ? await this.trustedChip(conversationId, chip) : undefined;
            // Stored before queueing, so a slow turn never holds later messages back from staff.
            said = await this.conversations.post(conversationId, { role: "guest", text, audience: "everyone", photos, ...(tapped ? { chip: tapped } : {}), ...(call ? { callId: call.callId } : {}) }, guest);
          } catch (err) {
            if (!reported) throw err;
            this.log.error(`danger ${reported.id} in ${conversationId}: the message could not be stored: ${String(err)}`);
            this.streamLine(writer, unavailableIn(clearLanguageOf(text)));
            return;
          }
          // The danger check, for every guest message right here: stored and not yet readable by
          // any round, before the settle and outside the queue, so it never waits behind a slow turn or is
          // folded into another message's round. It reads what the guest saw (a chip's words too). A
          // message the check takes is never added to `unread`; a danger stops the turn in flight, whose
          // reply is dropped (DANGER_STOP).
          let danger: DangerReply | null;
          try {
            danger = await this.agents.workflow.dangerTurn(conversationId, text, concierge, { chip: tapped });
          } catch (err) {
            if (!reported) throw err;
            this.log.error(`danger ${reported.id} in ${conversationId}: the check failed: ${String(err)}`);
            this.streamLine(writer, unavailableIn(clearLanguageOf(text)));
            return;
          }
          if (danger && (danger.silent || danger.messages.length)) {
            // Taken by the check: its own round, like a tap by rule, so the model's later history
            // has it and no restart reads it again (catchUp); the rule's messages carry that round too.
            await this.ruleRound(conversationId, said.id, danger, { guest: true });
            writer.write({ type: "data-guest-stored", data: { messageId: said.id } });
            if (danger.messages.length) {
              this.inFlight.get(conversationId)?.abort(DANGER_STOP);
              this.streamDanger(writer, danger);
            }
            return;
          }
          const unread = this.unread.get(conversationId) ?? new Set<string>();
          unread.add(said.id);
          this.unread.set(conversationId, unread);
        } finally {
          this.storing.set(conversationId, (this.storing.get(conversationId) ?? 1) - 1);
        }
        writer.write({ type: "data-guest-stored", data: { messageId: said.id } });
        // A visit's button counts only while what it answers is open; else it is the guest's words.
        const visitTap = reply ? VisitsService.actionOf(reply) : null;
        if (visitTap && (await this.visits?.talkState(conversationId))) this.visitTaps.set(said.id, visitTap);
        if (isConfirmChip(chip) && tapped !== chip) this.staleTaps.set(said.id, chip === "confirm_yes" ? "yes" : "no");
        if (call) this.phoneTurns.add(said.id);
        try {
          await this.serial(conversationId, () => this.round(conversationId, said.id, writer));
        } finally {
          this.phoneTurns.delete(said.id);
        }
      },
      onError: (err) => {
        this.log.error(`chat turn failed in ${conversationId}: ${String(err)}`);
        return APOLOGY;
      },
    });
  }

  /**
   * The guest's yes or no to "is it fixed?" counts by rule whoever is answering: the api
   * applies it (confirms, or reopens the job asked about) and Fixie's reply is what happened, posted
   * as an update (delivered in the guest's language). The concierge does not run for it, so neither a
   * model that only writes a sentence nor a take-over mid-turn can lose the answer, and nothing is
   * done twice. True when it was applied. Typed words stay with whoever reads them.
   */
  async answerByChip(conversationId: string, chip: "confirm_yes" | "confirm_no", messageId: string): Promise<boolean> {
    if (!this.workflow) return false;
    return (await this.workflow.confirmByChip(conversationId, chip === "confirm_yes" ? "yes" : "no", messageId)) !== null;
  }

  /**
   * The taps on "Yes" / "No" a round read, each answered by rule, in the order
   * stored: one offered when it arrived is judged under the case's lock (`answerByChip`; a double tap
   * or a tap the case moved past gets "We noted your answer already. …"), one not offered then is only
   * answered. Each tap gets its own round, its id, and the rule's reply carries the same round: in every
   * later history the tap stands right before its reply, and a restarted api never reads it again.
   */
  private async answerTaps(conversationId: string, taps: Message[]): Promise<void> {
    for (const tap of taps) {
      await this.conversations.markRead(conversationId, [tap.id], tap.id);
      const visit = this.visitTaps.get(tap.id);
      this.visitTaps.delete(tap.id);
      if (visit) await this.answerVisitTap(conversationId, visit, tap.id);
      else if (isConfirmChip(tap.chip) && !this.staleTaps.has(tap.id)) await this.answerByChip(conversationId, tap.chip, tap.id);
      else await this.workflow?.answerNoted(conversationId, tap.id, this.staleTaps.get(tap.id));
      this.staleTaps.delete(tap.id);
    }
  }

  /** A visit's button, answered by rule whoever answers the guest; one on something no longer open is "noted already". */
  private async answerVisitTap(conversationId: string, action: VisitAction, tapId: string): Promise<void> {
    const say = await this.visits?.act(conversationId, action, concierge).catch((err: Error) => {
      this.log.warn(`visit tap in ${conversationId}: ${err.message}`);
      return null;
    });
    if (!say) return void (await this.workflow?.answerNoted(conversationId, tapId, undefined));
    await this.conversations.post(
      conversationId,
      { role: "agent", text: say.text, audience: "everyone", ruleLine: true, filledValues: say.values, round: tapId, answersMessageId: tapId, ...(say.replies ? { replies: say.replies } : {}) },
      concierge,
    );
  }

  private async trustedChip(conversationId: string, chip: string | undefined): Promise<GuestChip | undefined> {
    const parsed = GuestChip.safeParse(chip);
    if (!parsed.success || !this.streams) return undefined;
    return (await this.streams.chipsOffered(conversationId)).includes(parsed.data) ? parsed.data : undefined;
  }

  /**
   * A team case's conversation has no guest, so it has no chat. A conversation that does not
   * exist (an old id after a demo reset) is not one: it keeps getting the apology, as before.
   */
  isTeamConversation(conversationId: string): Promise<boolean> {
    return this.conversations.isTeamConversation(conversationId);
  }

  async fixieAnswers(conversationId: string): Promise<boolean> {
    return (await this.conversations.get(conversationId)).mode === "agent";
  }

  /** A person took over: stop the concierge mid-turn; its unfinished reply is not stored. */
  @OnEvent(DOMAIN_EVENT)
  onTakeover(e: DomainEvent) {
    if (e.type === "conversation.mode_changed" && e.to !== "agent") this.inFlight.get(e.conversationId)?.abort();
  }

  private async recordMoneyAsk(conversationId: string, text: string) {
    // A request, not a mention: "I don't want a refund, I want it fixed" is none (asksForMoney).
    if (!this.cases || !asksForMoney(text)) return;
    const conv = await this.conversations.get(conversationId);
    if (conv.mode === "agent") return; // the concierge calls a person for money itself (ensureHandover records it)
    // The open case; else the latest while its refund is undecided or the guest still stays.
    const caseId = this.refunds ? await this.refunds.caseForMoneyAsk(conversationId) : (await this.cases.openCaseOf(conversationId))?.id;
    if (caseId) await this.cases.recordRefundRequest(caseId, guest);
  }

  /**
   * One round: the guest's messages that wait when a reply starts are read together and
   * answered once. A message already answered in an earlier round (it arrived while that round was
   * waiting to start) gets an empty reply on its own stream: its stored copy is there, and the answer
   * reached the guest on the earlier round's stream and the conversation's stream. A message that
   * arrives while a reply runs waits for the next round the same way.
   */
  private async round(conversationId: string, messageId: string, writer: UIMessageStreamWriter) {
    if (!this.unread.get(conversationId)?.has(messageId)) {
      // Read by an earlier round, which has ended (rounds run one after another): this stream says which
      // and how it ended, and carries no answer.
      const roundOf = this.readBy.get(messageId);
      this.readBy.delete(messageId);
      writer.write({ type: "start" });
      if (roundOf) writer.write({ type: "data-answered-with", data: { roundOf, ended: this.ended.get(conversationId)?.get(roundOf) ?? "no_answer" } });
      writer.write({ type: "finish" });
      return;
    }
    // A burst (several messages sent at once) settles before the round reads them; a
    // first message after a quiet while starts at once (one arriving during its round waits for the next).
    // A phone turn is one finished utterance: no burst to wait for.
    const phone = this.phoneTurns.delete(messageId);
    if (!phone && !(await this.lonely(conversationId, messageId))) await this.settle(conversationId);
    // A message stored but still in its danger check is not unread yet: wait for it, so a burst
    // is read as one round, as before the check (at most SETTLE_MAX_MS).
    await this.untilStored(conversationId);
    // What waits: every message stored and not read yet, this one among them, in the order stored. What
    // this round read is stored with the messages (`round`), so later rounds, and a restarted api, place them.
    // The first round of a conversation since the api started also reads what an earlier process stored
    // and never read (its request died with that process; the guest app will not send it again).
    if (!this.caughtUp.has(conversationId)) {
      this.caughtUp.add(conversationId);
      for (const id of await this.leftUnread(conversationId)) this.unread.get(conversationId)?.add(id);
    }
    const unread = this.unread.get(conversationId) ?? new Set<string>();
    this.unread.delete(conversationId);
    try {
      await this.conversations.markRead(conversationId, [...unread], messageId);
    } catch (err) {
      // Not read after all: back in line for the next round.
      const back = this.unread.get(conversationId) ?? new Set<string>();
      for (const id of unread) back.add(id);
      this.unread.set(conversationId, back);
      throw err;
    }
    for (const id of unread) if (id !== messageId) this.readBy.set(id, messageId);
    // How it ended, for the streams of the messages it read (written after it, in this queue): no answer
    // unless its answer is stored, whatever happens in between (an exception included).
    const ended = this.ended.get(conversationId) ?? new Map<string, RoundEnd>();
    this.ended.set(conversationId, ended);
    ended.set(messageId, "no_answer");
    // The round the concierge's reply carries: this one, unless it began with a tap (answerTaps).
    let wordsRound = messageId;
    try {
      const first = await this.conversations.messages(conversationId, { includeInternal: false });
      const read0 = first.filter((m) => m.round === messageId);
      // A tapped yes or no to "is it fixed?" is answered by rule, never by the concierge, per
      // message: in a round that read taps and typed words, the taps are applied first and the words
      // still go to the concierge, so nothing stays unread.
      // A stale tap (not offered when it arrived) counts as one only when there is a question it can be
      // about; while the guest tries the steps alone it is their words.
      for (const m of read0) if (this.staleTaps.has(m.id) && !(await this.workflow?.staleTapHasQuestion(conversationId))) this.staleTaps.delete(m.id);
      const isTap = (m: Message) => isConfirmChip(m.chip) || this.staleTaps.has(m.id) || this.visitTaps.has(m.id);
      const taps = read0.filter(isTap);
      const words = read0.filter((m) => !isTap(m));
      await this.answerTaps(conversationId, taps);
      if (!words.length) return;
      // The round began with a tap, which now has a round of its own: the words keep one of theirs.
      if (taps.some((m) => m.id === messageId)) {
        wordsRound = words[0]!.id;
        await this.conversations.markRead(conversationId, words.map((m) => m.id), wordsRound);
      }
      const all = taps.length ? await this.conversations.messages(conversationId, { includeInternal: false }) : first;
      const read = all.filter((m) => m.round === wordsRound);
      const history = roundHistory(all, wordsRound, { storing: (this.storing.get(conversationId) ?? 0) > 0, startedAt: this.startedAt });
      this.log.debug(`round in ${conversationId}: reads ${read.length} message(s); the model reads ${history.map((m) => (m.role === "guest" ? JSON.stringify(m.text.slice(0, 24)) : m.round ? `R(${m.round.slice(-4)})` : m.role)).join(", ")}`);
      // Each message's meaning: a tapped quick reply is read by its meaning, not its words.
      const text = read
        .map((m) => (m.chip ? CHIP_MEANING[m.chip] : m.text))
        .filter((t) => t.trim())
        .join("\n");
      this.log.debug(`round start in ${conversationId} at ${Date.now()}`);
      await this.run(conversationId, text, writer, history, wordsRound);
    } finally {
      const after = await this.conversations.messages(conversationId, { includeInternal: false }).catch(() => []);
      const mode = await this.conversations.get(conversationId).then((c) => c.mode).catch(() => "agent");
      ended.set(messageId, after.some((m) => m.role === "agent" && (m.round === messageId || m.round === wordsRound)) ? "answered" : mode !== "agent" ? "handed_over" : "no_answer");
    }
  }

  /** A turn stopped because a danger came in meanwhile: its reply is dropped, never stored; otherwise a person took over. */
  private stopped(writer: UIMessageStreamWriter, signal: AbortSignal) {
    if (signal.reason === DANGER_STOP) {
      writer.write({ type: "data-drop-reply", data: {} });
      writer.write({ type: "finish" });
    } else writer.write({ type: "data-handoff", data: { mode: "assisted" } });
  }


  /**
   * Guest messages an earlier process stored and no round read: newer than the conversation's
   * first read message and older than this process. Never in a conversation from before rounds.
   */
  private async leftUnread(conversationId: string): Promise<string[]> {
    const all = await this.conversations.messages(conversationId, { includeInternal: false });
    const firstRound = all.find((m) => m.round)?.createdAt;
    if (!firstRound) return [];
    return all.filter((m) => m.role === "guest" && !m.round && m.createdAt > firstRound && m.createdAt < this.startedAt).map((m) => m.id);
  }

  /**
   * At start-up: a conversation the concierge answers whose newest guest messages were stored by
   * an earlier process and never read (at most 15 minutes old) gets its round now; the answer reaches the
   * guest on the conversation's stream.
   */
  async onApplicationBootstrap() {
    if (env.test) return;
    await this.catchUp().catch((err: Error) => this.log.warn(`catching up on unread guest messages failed: ${err.message}`));
  }

  /** Runs a round for each conversation left with unread guest messages (start-up; tests call it). */
  async catchUp(now = new Date()): Promise<string[]> {
    const ids = await this.conversations.conversationsLeftUnread(new Date(now.getTime() - CATCH_UP_MS));
    for (const conversationId of ids) {
      if ((await this.conversations.get(conversationId)).mode !== "agent") continue;
      const left = await this.leftUnread(conversationId);
      if (!left.length) continue;
      this.caughtUp.add(conversationId);
      const unread = this.unread.get(conversationId) ?? new Set<string>();
      for (const id of left) unread.add(id);
      this.unread.set(conversationId, unread);
      const stream = createUIMessageStream({ execute: async ({ writer }) => this.serial(conversationId, () => this.round(conversationId, left[0]!, writer)) });
      const reader = stream.getReader();
      void (async () => {
        while (!(await reader.read()).done);
      })().catch(() => undefined);
    }
    return ids;
  }

  /** Nothing else of the guest's waits and they had not written for a while before this message. */
  private async lonely(conversationId: string, messageId: string): Promise<boolean> {
    const unread = this.unread.get(conversationId);
    if (!unread || unread.size !== 1 || (this.storing.get(conversationId) ?? 0) > 0) return false;
    const guests = (await this.conversations.messages(conversationId, { includeInternal: false })).filter((m) => m.role === "guest");
    const i = guests.findIndex((m) => m.id === messageId);
    const before = i > 0 ? guests[i - 1] : undefined;
    return !before || Date.parse(guests[i]!.createdAt) - Date.parse(before.createdAt) >= this.lonelyAfterMs;
  }

  /** Until no guest message of this conversation is still being stored and checked (at most SETTLE_MAX_MS). */
  private async untilStored(conversationId: string) {
    const until = Date.now() + SETTLE_MAX_MS;
    while ((this.storing.get(conversationId) ?? 0) > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
  }

  /** Until the guest has not written for SETTLE_MS (at most SETTLE_MAX_MS): a burst lands as one round. */
  private async settle(conversationId: string) {
    if (this.settleWait) return this.settleWait(conversationId);
    if (!this.settleMs) return;
    const until = Date.now() + this.settleMaxMs;
    for (;;) {
      const latest = (await this.conversations.messages(conversationId, { includeInternal: false })).filter((m) => m.role === "guest").at(-1);
      const quiet = latest ? Date.now() - Date.parse(latest.createdAt) : this.settleMs;
      if (quiet >= this.settleMs || Date.now() >= until) return;
      await new Promise((r) => setTimeout(r, Math.min(this.settleMs - quiet, until - Date.now())));
    }
  }

  private async run(conversationId: string, text: string, writer: UIMessageStreamWriter, history: Message[], round: string) {
    // A colleague answers, so the concierge does not run: a money request is still recorded on the case.
    await this.recordMoneyAsk(conversationId, text).catch((err: Error) => this.log.warn(`refund request not recorded in ${conversationId}: ${err.message}`));
    const stop = new AbortController();
    this.inFlight.set(conversationId, stop);
    turnStarted(conversationId);
    // Fixie's team notes of this turn go out as one note when it ends.
    const release = this.conversations.holdNotes(conversationId);
    try {
      if (this.agents.hasModel) await this.runTurn(conversationId, text, writer, stop.signal, history, round);
      else await this.cannotAnswer(conversationId, writer, { round, reason: "no model is configured" });
    } finally {
      if (this.inFlight.get(conversationId) === stop) this.inFlight.delete(conversationId);
      turnEnded(conversationId);
      await release().catch((err: Error) => this.log.warn(`team note after a turn in ${conversationId}: ${err.message}`));
    }
  }

  /** The round's history, else the conversation's as stored. */
  private async historyOf(conversationId: string, given?: Message[]): Promise<Message[]> {
    return given ?? (await this.conversations.messages(conversationId, { includeInternal: false }));
  }

  private async runTurn(conversationId: string, guestText: string, writer: UIMessageStreamWriter, takenOver: AbortSignal, given?: Message[], round?: string) {
    const conv = await this.conversations.get(conversationId);
    if (conv.mode !== "agent") {
      // A person has taken over: they answer from the ops console.
      writer.write({ type: "data-handoff", data: { mode: conv.mode } });
      return;
    }
    if (!conv.reservationId) return; // no guest, no concierge (the controller refuses it first)
    const history = await this.historyOf(conversationId, given);
    // What the guest wrote, for the rules a published change adds: the tools read it from the run.
    const scope: ConversationScope = { conversationId, reservationId: conv.reservationId };
    // Every time also as local text (checkOutLocal: "12:00 tomorrow (Fri 27 Nov)"): a model reads ISO
    // in UTC, and its team notes said 11:00 for a 12:00 checkout.
    const raw = await this.agents.deps.concierge.stayContext(scope);
    // What the guest said about this problem, for the rules a published change adds: the tools read it from the run.
    scope.guestSaid = guestWordsForCase(raw, history);
    // Now as `now: "Friday 27 November, 01:02"`, not a "localTime" label: the model wrote "Local time
    // Fri 01:02." into its team note.
    const local = withLocalTimes(withPlainNow(raw, raw.unit.city), { city: raw.unit.city });
    const stay = local;
    // Whether the team has Fixie's summary of this case already: later notes say only what is new.
    const openedAt = stay.activeCase?.openedAt;
    const teamHasSummary =
      !!openedAt &&
      (await this.conversations.messages(conversationId, { includeInternal: true })).some((m) => m.audience !== "everyone" && m.author?.id === FIXIE_MEMBER.id && m.createdAt >= openedAt);
    const callId = callOfRound(history, round);
    const output = await this.agents.mastra.getAgent(callId ? "phoneConcierge" : "concierge").stream([contextNote(stay, history, { teamHasSummary, language: await this.conversations.languageOf(conversationId), phone: !!callId }), ...toModelMessages(history, await this.recentPhotos(history))], {
      requestContext: conversationContext(scope),
      maxSteps: callId ? PHONE_MAX_STEPS : 8,
      abortSignal: AbortSignal.any([AbortSignal.timeout(this.turnTimeoutMs), takenOver]),
      ...turnOptions(),
    });

    const ui = toAISdkStream(output, {
      from: "agent",
      version: "v7",
      onError: (err) => {
        this.log.error(`concierge failed in ${conversationId}: ${String(err)}`);
        return APOLOGY;
      },
    }) as ReadableStream<UIMessageChunk>;

    // Forward text and lifecycle chunks; replace tool traffic (inputs, outputs, staff notes,
    // raw errors) with a plain activity label; keep every text segment for the stored reply.
    const segments = new Map<string, string>();
    let failure: string | null = null;
    let lastActivity = "";
    // The safety net: each sentence is checked before the guest sees it; while nobody has
    // accepted the job, "is coming" / "on the way" / "unterwegs" becomes the true sentence (once).
    const lang = guestLanguage(history.filter((m) => m.role === "guest").map((m) => m.text));
    const gates = new Map<string, SentenceGate>();
    const pendingSpace = new Map<string, string>();
    const saidBefore = history.filter((m) => m.role === "agent" && !m.internal).slice(-2).map((m) => m.text);
    const net = new TruthNet(stay.activeCase, { lang, names: firstNames(conv.members), saidBefore });
    const checked = (sentence: string) => this.checkSentence(scope, sentence, net);
    // The reply streams as it is written. From the moment the model starts a call that can open a case
    // (open_case), what follows is held: if that turn opened a danger, the reply is dropped and the
    // rule's messages (stored, on the conversation's stream) are the answer; otherwise it is released
    //. A few words before the call may be seen for a moment.
    const held: UIMessageChunk[] = [];
    let holding = false;
    const out = (c: UIMessageChunk) => (holding ? held.push(c) : writer.write(c));
    // Steps handed in this turn: the model called give_steps; recorded only if the reply
    // also holds them as a numbered list (a turn that only asks a question has none).
    let gaveSteps = false;
    // The apartment's files Fixie read in this turn: kept by the api, stored as the reply's sources (team only).
    this.agents.takeFileHits(conversationId);
    // The plan card a where_is answer brings: stored with the reply; the last one wins.
    const toolNames = new Map<string, string>();
    const toolStarted = new Map<string, number>();
    let planCard: C.MessagePart | null = null;
    const reader = ui.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.type === "text-delta" || value.type === "text-end") {
        if (takenOver.aborted) break;
        const gate = gates.get(value.id) ?? new SentenceGate();
        gates.set(value.id, gate);
        const ready = value.type === "text-delta" ? gate.push(value.delta) : [gate.flush()];
        for (const sentence of ready) {
          if (!sentence) continue;
          const checkedSentence = await checked(sentence);
          if (!checkedSentence.trim()) continue;
          // The space after a sentence goes out only before the next one: a dropped last sentence leaves no trailing space.
          const body = checkedSentence.replace(/\s+$/, "");
          const delta = (pendingSpace.get(value.id) ?? "") + body;
          pendingSpace.set(value.id, checkedSentence.slice(body.length));
          segments.set(value.id, (segments.get(value.id) ?? "") + delta);
          out({ type: "text-delta", id: value.id, delta });
        }
        if (value.type === "text-end") out(value);
        continue;
      }
      if (value.type.startsWith("tool-")) {
        const toolName = "toolName" in value ? String(value.toolName) : "";
        const label = CONCIERGE_ACTIVITY[toolName] ?? "Working on it…";
        if (toolName === "open_case") holding = true;
        // For the server log only (never the guest): which tool the concierge called, with what.
        if (value.type === "tool-input-available") this.log.debug(`concierge tool in ${conversationId}: ${toolName} ${JSON.stringify((value as { input?: unknown }).input ?? {}).slice(0, 400)}`);
        if (value.type === "tool-input-available" && toolName === "give_steps") gaveSteps = true;
        const callId = "toolCallId" in value ? String(value.toolCallId) : "";
        if (toolName && callId) toolNames.set(callId, toolName);
        if (value.type === "tool-input-available") toolStarted.set(callId, Date.now());
        if (value.type === "tool-output-available") this.log.debug(`concierge tool in ${conversationId}: ${toolNames.get(callId)} took ${Date.now() - (toolStarted.get(callId) ?? Date.now())} ms`);
        if (value.type === "tool-output-available" && toolNames.get(callId) === "where_is") planCard = planCardOf((value as { output?: unknown }).output) ?? planCard;
        if ((value.type === "tool-input-start" || value.type === "tool-input-available") && label !== lastActivity) {
          lastActivity = label;
          writer.write({ type: "data-activity", data: { label }, transient: true });
        }
        continue;
      }
      if (takenOver.aborted) break;
      // Hold back errors until we know whether the rules concierge can answer instead.
      if (value.type === "error") {
        failure = value.errorText;
        continue;
      }
      // Stopped by the time limit (a take-over broke out above): a failure like an error, so the rules
      // answer and the team gets a note, never an empty reply.
      if (value.type === "abort") {
        failure ??= `no answer within ${Math.round(this.turnTimeoutMs / 1000)} s`;
        continue;
      }
      if (value.type === "finish" && (failure || value.finishReason === "error")) {
        failure ??= "finished with an error";
        continue;
      }
      out(value);
    }

    const rule = this.agents.workflow.takeRaised(conversationId);
    if (takenOver.aborted) {
      this.stopped(writer, takenOver);
      return;
    }
    if (rule) {
      this.log.log(`danger opened by the model in ${conversationId}: its own text is dropped, the playbook's messages are the answer`);
      if (round) await this.ruleRound(conversationId, round, rule);
      writer.write({ type: "data-drop-reply", data: {} });
      writer.write({ type: "finish" });
      return;
    }
    for (const c of held) writer.write(c);
    const said = [...segments.values()].some((t) => t.trim());
    if (failure) {
      const reason = (await Promise.resolve(output.error).catch(() => null)) ?? failure;
      const fallback = !said;
      await this.conversations.post(
        conversationId,
        { role: "system", text: `Fixie could not answer: ${String(reason).slice(0, 300)}`, audience: "team" },
        concierge,
      );
      if (fallback) {
        await this.cannotAnswer(conversationId, writer, { round, continuing: true, reason: "the model failed" });
        return;
      }
      writer.write({ type: "error", errorText: APOLOGY });
      writer.write({ type: "finish", finishReason: "error" });
    }
    const reply = [...segments.values()].map((s) => s.trim()).filter(Boolean).join("\n\n");
    const hits = this.agents.takeFileHits(conversationId);
    // Before the reply is stored: the guest's view that follows it carries "That worked / Still not working".
    if (reply && gaveSteps && NUMBERED_LIST.test(reply)) await this.agents.deps.concierge.markStepsHanded?.(scope);
    if (reply) {
      const stored = await this.conversations.post(conversationId, { role: "agent", text: reply, audience: "everyone", ...(round ? { round } : {}), ...(hits.length ? { sources: citedIn(reply, hits) } : {}), ...(planCard ? { parts: [planCard] } : {}), ...(callId ? { callId } : {}) }, concierge);
      writer.write({ type: "data-agent-stored", data: { messageId: stored.id } });
    }
  }

  /**
   * A danger the rule answered is a round of its own: the guest message it took is read
   * with that round (`guest`), and the rule's stored messages are its reply. Never fails the turn.
   */
  private async ruleRound(conversationId: string, round: string, reply: DangerReply, opts: { guest?: boolean } = {}) {
    try {
      if (opts.guest) await this.conversations.markRead(conversationId, [round], round);
      await this.conversations.setReplyRound(conversationId, reply.messages.flatMap((m) => (m.messageId ? [m.messageId] : [])), round);
    } catch (err) {
      this.log.warn(`danger round in ${conversationId} not recorded: ${String(err)}`);
    }
  }

  /**
   * A danger's messages, streamed to the guest like a reply: the first stored one with its id
   * (the rest reach the guest app on its stream as stored messages); when none could be stored, all of
   * them in this reply.
   */
  private streamDanger(writer: UIMessageStreamWriter, reply: DangerReply, opts: { started?: boolean } = {}) {
    const first = reply.messages[0];
    const stored = !!first?.messageId;
    const text = stored ? first!.text : reply.messages.map((m) => m.text).join("\n\n");
    const id = newId("txt");
    if (!opts.started) writer.write({ type: "start" });
    writer.write({ type: "text-start", id });
    writer.write({ type: "text-delta", id, delta: text });
    writer.write({ type: "text-end", id });
    writer.write({ type: "finish" });
    if (stored) writer.write({ type: "data-agent-stored", data: { messageId: first!.messageId! } });
  }

  /** One fixed line to the guest, streamed like a reply and not stored (the caller stores what it must). */
  private streamLine(writer: UIMessageStreamWriter, text: string, opts: { started?: boolean } = {}) {
    const id = newId("txt");
    if (!opts.started) writer.write({ type: "start" });
    writer.write({ type: "text-start", id });
    writer.write({ type: "text-delta", id, delta: text });
    writer.write({ type: "text-end", id });
    writer.write({ type: "finish" });
  }

  /** Fixie cannot answer this turn: the guest gets the fixed line, and a colleague is called in to answer. */
  private async cannotAnswer(conversationId: string, writer: UIMessageStreamWriter, opts: { round?: string; continuing?: boolean; reason: string }) {
    const conv = await this.conversations.get(conversationId);
    if (conv.mode !== "agent") {
      writer.write({ type: "data-handoff", data: { mode: conv.mode } });
      return;
    }
    if (!conv.reservationId) return;
    const scope: ConversationScope = { conversationId, reservationId: conv.reservationId };
    await this.agents.deps.concierge.callPerson(scope, { kind: "needs_answer", reason: `Fixie could not answer (${opts.reason}).` }).catch((err: Error) => this.log.warn(`no colleague called in ${conversationId}: ${err.message}`));
    const line = unavailableIn(await this.conversations.languageOf(conversationId).catch(() => null));
    this.streamLine(writer, line, { started: opts.continuing });
    const callId = callOfRound(await this.historyOf(conversationId), opts.round);
    const stored = await this.conversations.post(conversationId, { role: "agent", text: line, audience: "everyone", ...(opts.round ? { round: opts.round } : {}), ...(callId ? { callId } : {}) }, concierge);
    writer.write({ type: "data-agent-stored", data: { messageId: stored.id } });
  }

  /**
   * One sentence of the model's reply, as the guest may see it: unchanged, unless it says
   * someone is coming while nobody has accepted the job; then the true sentence, once per turn.
   */
  private async checkSentence(scope: ConversationScope, sentence: string, net: TruthNet): Promise<string> {
    // A colleague may have joined during the turn; read the case again only when a sentence might claim something.
    const room = await this.conversations.get(scope.conversationId);
    const wrote = new Set((await this.conversations.messages(scope.conversationId, { includeInternal: false })).filter((m) => m.role === "staff").map((m) => m.author?.id));
    net.setNames(firstNames(room.members), firstNames(room.members.filter((m) => !wrote.has(m.id))));
    if (net.mayClaim(sentence)) net.setView((await this.agents.deps.concierge.stayContext(scope)).activeCase);
    const before = net.fired;
    const out = net.check(sentence);
    if (net.fired > before) this.log.warn(`safety net: a claim that someone is coming or working before anyone accepted, in ${scope.conversationId}`);
    return out;
  }

  /** The newest guest photos (bounded, so a long chat doesn't send the model every picture again). */
  private async recentPhotos(history: Message[]): Promise<Map<string, Photo>> {
    const refs = history.filter((m) => m.role === "guest" && m.audience === "everyone").flatMap((m) => m.attachments).slice(-MAX_PHOTOS_TO_MODEL);
    const photos = new Map<string, Photo>();
    for (const r of refs) photos.set(r.id, await this.conversations.photo(r.id));
    return photos;
  }

  /** Until this conversation's guest messages are stored and its rounds have ended (at most `withinMs`). */
  async settled(conversationId: string, withinMs = SETTLED_WITHIN_MS): Promise<void> {
    const until = Date.now() + withinMs;
    await new Promise((r) => setTimeout(r, 300));
    while ((this.storing.get(conversationId) ?? 0) > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    const queue = this.queues.get(conversationId);
    if (queue) await Promise.race([queue.catch(() => undefined), new Promise((r) => setTimeout(r, Math.max(0, until - Date.now())))]);
  }

  /** Run work after the conversation's previous turn has finished. */
  private serial<T>(key: string, work: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(work);
    this.queues.set(key, next);
    // The caller handles `next`'s error; this cleanup chain must not leave an unhandled rejection.
    next
      .finally(() => {
        if (this.queues.get(key) === next) {
          this.queues.delete(key);
          // Nothing in line: the rounds that ended have told every stream that waited on them.
          this.ended.delete(key);
          if (!(this.storing.get(key) ?? 0) && !this.unread.get(key)?.size) this.storing.delete(key);
        }
      })
      .catch(() => undefined);
    return next;
  }
}

/** How the models are told to say a time. */
export const TIMES = "Every time is given twice: an ISO field in UTC for code, and the same time as local text beside it (…Local, the apartment's zone). Say and write the Local one, as written; never read an ISO time yourself.";

/** A move of the guest, as the context note says it: from and to by name, the local time as said. */
export interface MoveMark {
  at: string;
  atLocal: string;
  from: string;
  to: string;
}

/** The latest move of this stay, from the stay context (with its local times), if it was moved. */
export function moveOf(stay: GuestSafeContext): MoveMark | null {
  const m = stay.movedFrom;
  if (!m) return null;
  const atLocal = (m as { atLocal?: string }).atLocal ?? m.at;
  return { at: m.at, atLocal, from: m.apartment, to: stay.unit.name };
}

/**
 * The stay, the case in progress and its playbook, so the model doesn't fetch them each turn. `stay`
 * already carries its local times (withLocalTimes).
 */
/**
 * Where the help stands, as a rule for this turn: nobody is "coming" before someone accepted.
 * Null without a case.
 */
export function whoIsComing(view: GuestCaseView | null): string | null {
  if (!view) return null;
  switch (view.progress) {
    case "waiting":
      return "The team was asked and nobody has accepted the job yet. If you have not said so in this chat yet, say that you asked the team, that nobody has taken it yet, and that you will tell the guest here as soon as someone is on the way; once said, do not repeat it unless the guest asks or says there is still no answer; then say again, plainly, that nobody has taken it yet. Do not say anyone is coming, on the way, nearby, being sent, or working on it.";
    case "coming":
      return view.etaLocal
        ? `A time is set: around ${view.etaLocal}. Say that time. Do not say anyone is on the way.`
        : "A person has taken the job; there is no time yet. Say they have taken it. Do not say they are on the way or coming, and give no time.";
    case "started":
      return "The work has started: you may say someone is working on it.";
    case "on_hold":
      return "The job cannot go on as planned. Do not repeat an earlier time; say you will update the guest here.";
    case "late":
      return "The time given has passed and the work has not started. Do not repeat that time; say the team is checking and you will write here.";
    default:
      return view.stage === "confirm" ? "The job is marked done: ask whether it works now." : "Nobody has been asked to come. Do not say anyone is coming or working on it.";
  }
}

/** First names of the colleagues in the room (the net knows them as subjects; the model never gets them from here). */
const firstNames = (members: { name: string }[] | undefined) => (members ?? []).map((m) => m.name.split(" ")[0]!).filter((n) => n && n !== "Fixie");

/** The case's playbook, or the one the guest's words point to before there is a case. */
const stay0Playbook = (stay: GuestSafeContext, said: string) => (stay.activeCase ? getPlaybook(stay.activeCase.playbookId) : (classify(said) ?? undefined)) ?? null;

/** The guest's words a round read were said in a phone call: its id (Fixie's reply joins the call). */
function callOfRound(history: Message[], round?: string): string | undefined {
  if (!round) return undefined;
  return history.find((m) => m.role === "guest" && m.round === round && m.callId)?.callId;
}

const PHONE_MAX_STEPS = 5;
/** Longer than a turn may run, so a call's summary includes its last reply. */
const SETTLED_WITHIN_MS = 120_000;

const PHONE_CALL =
  "This turn is a phone call. A voice reads your reply aloud; the guest hears it and cannot see it. Speak English. Answer in one to three short spoken sentences: no lists, numbering, links, markdown or emoji. Give self-help steps one at a time: say one step, then ask the guest to tell you when it is done. Say a code or password slowly, one character at a time. When you hand the guest to a person, say that a colleague has it and will get back to them on this call or in the chat; never promise only one of the two.";

/** A safety fault the guest names ("… a sleepless night because of the smoke detector"): its own case, also when they mostly ask about something else. */
function safetyNamedOf(said: string) {
  const named = playbooks.filter((x) => x.category === "safety" && !x.danger && x.tickets.length > 0 && matchedWords(x, said).length > 0);
  return named.length ? { safetyNamed: { playbooks: named.map((x) => ({ id: x.id, title: x.title })), rule: "The guest names these safety problems. Open a case for each (open_case) in this turn and handle it as its playbook says, beside the answer to anything else they ask, even when they mostly ask about something else." } } : {};
}

export function contextNote(given: GuestSafeContext, history: Message[], extra: { teamHasSummary?: boolean; language?: string; phone?: boolean } = {}): ModelMessage {
  // After a move only what the guest wrote since counts as their problem: the old one is the old
  // apartment's. No case yet: the playbook those words point to, so the first reply needs no lookups.
  const since = given.movedFrom && !given.activeCase ? given.movedFrom.at : null;
  const said = history
    .filter((m) => m.role === "guest" && (!since || !m.createdAt || m.createdAt > since))
    .map((m) => m.text)
    .join("\n");
  // A published change that skips the self-help steps for what the guest said about this problem (not
  // earlier in the stay): no steps in the stay or the playbook, and one line why.
  const followed = followedRules(given, guestWordsForCase(given, history), stay0Playbook(given, said));
  const stay = followed.stay;
  const p = followed.playbook ?? undefined;
  const playbook = p
    ? {
        id: p.id,
        title: p.title,
        intake: p.intake,
        selfServe: p.selfServe && stepsApplyBehind(p, stay.unit.access.door) ? p.selfServe : null,
        ...(followed.skipped ? { selfHelp: `${followed.skipped.line} Offer no steps to try.` } : {}),
        guestComms: p.guestComms,
        ...(p.answerOnly ? { answerOnly: { how: p.answerOnly.how, fault: p.answerOnly.fault } } : {}),
        // Fixie settles it alone: no colleague unless the playbook names one.
        ...(p.settle
          ? {
              settle: {
                changes: p.settle.changes,
                how: "No colleague and no approval, also when a colleague was asked earlier: read stay_times now, then change_stay_times in the turn the guest gives a time that fits. If it does not fit, decline it kindly with the reason the result gives: a later check-out is then declined with the result's guestMessage (a plain no with help for the luggage), with no other time; an earlier check-in may offer the earliest time or to leave the luggage. Never answer with 'no reply from the team yet'. A colleague only for these:",
                toPerson: p.settle.toPerson,
              },
            }
          : {}),
        // A danger: the system says the safety message and asks the intake by rule.
        ...(p.danger
          ? {
              danger:
                "This is a danger to people. The system has already posted the playbook's safety message to the guest, word for word, and asks the intake questions itself. Never shorten, reword or contradict it; never tell the guest to go back inside; if the guest asks what to do, say that the safety steps above still apply. Answer anything else briefly.",
            }
          : {}),
      }
    : null;
  // What the guest already answered: never ask it again.
  const intakeSoFar = p && stay.activeCase ? intakeState(p, history, stay.activeCase.openedAt).filter((q) => q.asked).map((q) => ({ question: q.question, answered: q.answer !== null, answer: q.answer })) : [];
  const last = history.filter((m) => m.role === "guest").at(-1)?.text ?? "";
  const health = healthAtRisk(last) ? { health: healthRule(stay.unit.timeZone) } : {};
  const move = moveOf(stay);
  // The move in words, while it is what the conversation's latest case ended with.
  const afterMove =
    move && !stay.activeCase && stay.lastCase?.outcome === "moved"
      ? {
          afterMove: `The guest was moved from ${move.from} to ${move.to} at ${move.atLocal}${stay.movedFrom?.because ? `, because of: ${stay.movedFrom.because}` : ""}. The colleague's message with the new address and access is right: the stay shows ${move.to} because the guest lives there now. What the guest wrote before the move is about ${move.from}; its repair goes on there without them, and they need do nothing. Never say the move is a mistake. Open a case for that same problem again only with confirmedInNewApartment: true, when the guest's own words say it is also wrong in ${move.to}; if that is not clear, ask them. Anything else (another problem, a question, a request for a person) is handled as usual.`,
        }
      : {};
  // One language, the guest's latest.
  // Only when the latest message says it clearly (no tie, no quote): else the model follows the guest.
  // A short or unclear message ("ok"): the language the conversation is in.
  const lang = clearLanguageOf(history.filter((m) => m.role === "guest").at(-1)?.text) ?? (extra.language as Lang | undefined) ?? null;
  const answerIn = extra.phone ? { phoneCall: PHONE_CALL } : lang ? { answerIn: `${languageName(lang)} (the language of the guest's latest message)` } : {};
  const coming = whoIsComing(stay.activeCase);
  // While the guest waits on the team: how to word it.
  // An escalated case with no job the guest waits on (a hand-over, a decision) waits on the team too.
  const waiting = stay.activeCase?.progress === "waiting" || (!!stay.activeCase?.statusIsEscalation && !stay.activeCase.progress && stay.activeCase.stage !== "confirm");
  const wording = stay.activeCase
    ? { wording: [...(waiting && asksAfterAnswer(last) ? [WORDING.untaken] : []), ...(waiting ? [WORDING.nextStep] : []), WORDING.noRepeat, ...(p?.settle ? [WORDING.ruledOut] : [])] }
    : {};
  const note = stay.activeCase
    ? {
        stay,
        playbook,
        intakeSoFar,
        rule: "Never ask a question listed in intakeSoFar a second time, in any words. Use its answer when it was answered.",
        ...(coming ? { whoIsComing: coming } : {}),
        ...wording,
        teamHasSummary: !!extra.teamHasSummary,
        // A different problem said now opens its own case with one of these (open_case).
        otherPlaybooks: playbooks.filter((x) => x.id !== p?.id).map((x) => ({ id: x.id, title: x.title })),
        ...answerIn,
        times: TIMES,
        ...health,
      }
    : { stay, ...health, ...afterMove, ...answerIn, times: TIMES, likelyPlaybook: playbook, ...safetyNamedOf(last), otherPlaybooks: playbooks.filter((x) => x.id !== p?.id).map((x) => ({ id: x.id, title: x.title, signals: x.signals })) };
  return { role: "system", content: `Context for this turn (already loaded):\n${JSON.stringify(note)}` };
}

/** Our stored messages → model messages. Staff replies count as our side of the conversation. */
export function toModelMessages(history: Message[], photos: Map<string, Photo> = new Map()): ModelMessage[] {
  return history
    .filter((m) => m.audience === "everyone" && m.role !== "system")
    .map((m): ModelMessage => {
      // What the guest was shown (a rule line in their language).
      if (m.role !== "guest") return { role: "assistant", content: m.role === "staff" ? `(A colleague replied) ${m.text}` : (m.guestText ?? m.text) };
      const images = m.attachments.flatMap((a) => {
        const p = photos.get(a.id);
        return p ? [{ type: "file" as const, mediaType: p.mediaType, data: { type: "data" as const, data: p.data } }] : [];
      });
      // Older photos beyond the limit still count as "the guest sent a photo".
      // A tapped quick reply: its meaning, whatever language it was shown in.
      const words = m.text || (m.attachments.length ? "(sent a photo)" : "");
      const text = m.chip ? `${words}\n(The guest tapped the quick reply meaning "${CHIP_MEANING[m.chip]}".)` : words;
      return images.length ? { role: "user", content: [...images, ...(text ? [{ type: "text" as const, text }] : [])] } : { role: "user", content: text };
    });
}

const WORDS = (t: string) => new Set(t.toLowerCase().match(/\p{L}{5,}/gu) ?? []);

/**
 * Which of the passages Fixie read the reply drew on, as its sources (team only): those that share at
 * least three longer words with it and nearly as many as the closest one; none does (the reply is in the
 * guest's language): the best-ranked one.
 * Each file and page once.
 */
export function citedIn(reply: string, hits: C.FileHit[]): C.MessageSource[] {
  const said = WORDS(reply);
  const overlap = hits.map((h) => [...WORDS(h.text)].filter((w) => said.has(w)).length);
  const top = Math.max(0, ...overlap);
  const used = hits.filter((_, i) => overlap[i]! >= Math.max(3, Math.ceil(top * 0.6)));
  const out = (used.length ? used : hits.slice(0, 1)).map((h) => ({ fileId: h.fileId, ...(h.page !== null ? { page: h.page } : {}) }));
  return out.filter((x, i) => out.findIndex((y) => y.fileId === x.fileId && y.page === x.page) === i);
}

/** The plan card a where_is answer carries: the found marker, or the alternative to a team-only one. */
export function planCardOf(output: unknown): C.MessagePart | null {
  const o = output as C.WhereIsResult | undefined;
  if (!o || typeof o !== "object") return null;
  if (o.status === "found") return o.card;
  if (o.status === "several") return o.markers[0]?.card ?? null;
  if (o.status === "team_only") return o.alternative?.card ?? null;
  return null;
}
