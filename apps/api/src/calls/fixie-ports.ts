import { EntityManager } from "@mikro-orm/postgresql";
import { turnOptions } from "../agents/turn-options.js";
import { Injectable, Logger } from "@nestjs/common";
import { FIXIE_MEMBER, type Actor, type CallInfo, type CallUtterance } from "@stayfix/contracts";
import { AgentsService } from "../agents/agents.service.js";
import { ChatService } from "../chat/chat.service.js";
import { allSecrets } from "../domain/access-codes.js";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { EventBus, makeEvent } from "../domain/event-bus.js";
import { MessageSchema } from "../entities/index.js";
import type { CallConcierge, CallTranscript, Caller, RoundInput, RoundPiece } from "./ports.js";

const SYSTEM: Actor = { type: "system" };
const GUEST: Actor = { type: "guest" };
const CONCIERGE: Actor = { type: "agent", agentId: "concierge" };
const staffActor = (c: Caller): Actor => ({ type: "staff", staffId: c.id, name: c.name });

export const HANDED_OVER = "A colleague will join this call shortly. Please stay on the line.";
const SECRETS_FOR_MS = 30_000;
export const SORRY = "Sorry, I couldn't answer that just now. Could you say it again?";

/** The call on record: its lines are the conversation's messages (line "phone"), its moments are events, and the team gets a summary. */
@Injectable()
export class MessagesTranscript implements CallTranscript {
  private readonly log = new Logger("CallTranscript");
  /** Each call's writes, in order: the call ends and is summarised only after the last one. */
  private readonly writes = new Map<string, Promise<void>>();

  constructor(
    private readonly conversations: ConversationsService,
    private readonly workflow: CaseWorkflowService,
    private readonly bus: EventBus,
    private readonly agents: AgentsService,
    private readonly chat: ChatService,
  ) {}

  async started(call: CallInfo) {
    await this.bus.run(async ({ emit }) => emit(makeEvent("call.started", GUEST, { conversationId: call.conversationId, callId: call.id })));
  }

  /** A colleague on the call answers the guest, as replying in the chat does: they take the guest's work. */
  async joined(call: CallInfo, colleague: Caller) {
    const actor = staffActor(colleague);
    await this.bus.run(async ({ emit }) => emit(makeEvent("call.joined", actor, { conversationId: call.conversationId, callId: call.id, staffId: colleague.id, staffName: colleague.name })));
    await this.workflow.answerGuest(call.conversationId, { mode: "assisted", assigneeId: colleague.id }, actor);
  }

  async utterance(call: CallInfo, u: CallUtterance, stored: boolean) {
    if (stored || !u.text.trim()) return;
    const write = (this.writes.get(call.id) ?? Promise.resolve()).then(() => this.store(call, u));
    this.writes.set(call.id, write.catch(() => undefined));
    await write;
  }

  private async store(call: CallInfo, u: CallUtterance) {
    const at = new Date(u.startedAt);
    if (u.speaker === "guest") await this.conversations.post(call.conversationId, { role: "guest", text: u.text, audience: "everyone", callId: call.id, at }, GUEST);
    else if (u.speaker === "agent") await this.conversations.post(call.conversationId, { role: "agent", text: u.text, audience: "everyone", author: FIXIE_MEMBER, callId: call.id, at }, CONCIERGE);
    else {
      const colleague = call.participants.find((p) => p.speaker === "staff" && p.name === u.speakerName);
      const actor: Actor = colleague ? { type: "staff", staffId: colleague.id, name: colleague.name } : SYSTEM;
      await this.conversations.post(call.conversationId, { role: "staff", text: u.text, audience: "everyone", callId: call.id, at }, actor);
    }
  }

  async ended(call: CallInfo) {
    await this.writes.get(call.id);
    this.writes.delete(call.id);
    const durationS = Math.max(0, Math.round((Date.parse(call.endedAt ?? call.startedAt) - Date.parse(call.startedAt)) / 1000));
    await this.bus.run(async ({ emit }) =>
      emit(makeEvent("call.ended", SYSTEM, { conversationId: call.conversationId, callId: call.id, durationS, reason: call.endReason ?? "dropped" })),
    );
    // The last turn's words and Fixie's reply are stored by the chat round: the summary reads them.
    await this.chat.settled(call.conversationId);
    await this.summarise(call).catch((e: Error) => this.log.warn(`call summary for ${call.id}: ${e.message}`));
  }

  private async summarise(call: CallInfo) {
    if (!this.agents.hasModel) return;
    const lines = (await this.conversations.messages(call.conversationId, { includeInternal: false })).filter((m) => m.callId === call.id);
    const said = lines.filter((m) => m.role === "guest" || m.role === "staff").length;
    if (!said) return;
    const transcript = lines
      .map((m) => `${m.role === "guest" ? "Guest" : m.role === "staff" ? (m.author?.name ?? "Colleague") : "Fixie"}: ${m.text}`)
      .join("\n");
    const out = await this.agents.mastra.getAgent("callSummarizer").generate([{ role: "user", content: transcript }], { abortSignal: AbortSignal.timeout(20_000), ...turnOptions() });
    const text = out.text.trim();
    if (text) await this.conversations.post(call.conversationId, { role: "agent", text: `Phone call summary: ${text}`, audience: "team", author: FIXIE_MEMBER, callId: call.id }, CONCIERGE);
  }
}

/**
 * Fixie on the phone is Fixie in the chat: each finished guest turn is a chat turn (stored with
 * the call, the danger check first, the round with the guest's own scope and tools), and its
 * streamed reply is what the voice says.
 */
@Injectable()
export class FixieCallConcierge implements CallConcierge {
  constructor(
    private readonly chat: ChatService,
    private readonly em: EntityManager,
    private readonly conversations: ConversationsService,
  ) {}

  /** Every stored door code and Wi-Fi password, longest first: none is ever said aloud. */
  private secrets: string[] = [];
  private secretsAt = 0;

  private async loadSecrets() {
    if (Date.now() - this.secretsAt < SECRETS_FOR_MS) return;
    this.secrets = (await allSecrets(this.em.fork())).filter((s) => s.length >= 4).sort((a, b) => b.length - a.length);
    this.secretsAt = Date.now();
  }

  unsaid(phrase: string): string {
    return this.secrets.reduce((t, s) => t.split(s).join("the code in your chat"), phrase);
  }

  /** A line Fixie says that no round stores (the handover, the apology): stored with the call. */
  private async said(call: RoundInput["call"], text: string) {
    await this.conversations.post(call.conversationId, { role: "agent", text, audience: "everyone", author: FIXIE_MEMBER, callId: call.id }, CONCIERGE);
  }

  /**
   * The rules' own lines for this turn (a danger's safety text and who answers): written for the
   * chat, so they join the call and the voice says each of them.
   */
  private async ruleLines(call: RoundInput["call"], guestMessageId: string | null, taken: { dropped: boolean; stored: string[] }): Promise<string[]> {
    if (!guestMessageId) return [];
    const em = this.em.fork();
    // The danger check stamps its own lines with the round of the guest message it took.
    const lines = await em.find(
      MessageSchema,
      { conversation: call.conversationId, audience: "everyone", role: { $ne: "guest" }, callId: null, round: guestMessageId },
      { orderBy: { seq: "asc" } },
    );
    // Only a turn the danger check took: its reply was dropped, or what it streamed is a rule's line.
    if (!lines.length || !(taken.dropped || lines.some((m) => taken.stored.includes(m.id)))) return [];
    await em.nativeUpdate(MessageSchema, { id: { $in: lines.map((m) => m.id) } }, { communicationType: "phone", callId: call.id });
    return lines.map((m) => m.text);
  }

  async *round({ call, utterance }: RoundInput, signal: AbortSignal): AsyncIterable<RoundPiece> {
    const reader = this.chat.turn(call.conversationId, utterance.text, [], undefined, { callId: call.id }).getReader();
    await this.loadSecrets();
    let guestMessageId: string | null = null;
    let handedOver = false;
    let spoke = false;
    let dropped = false;
    const stored: string[] = [];
    try {
      while (!signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value.type === "text-delta") {
          spoke = true;
          yield { text: value.delta };
        } else if (value.type === "text-end") yield { text: " " };
        else if (value.type === "data-activity") yield { busy: (value.data as { label: string }).label };
        else if (value.type === "data-guest-stored") guestMessageId = (value.data as { messageId: string }).messageId;
        else if (value.type === "data-drop-reply") dropped = true;
        else if (value.type === "data-agent-stored") stored.push((value.data as { messageId: string }).messageId);
        else if (value.type === "data-handoff" && !handedOver) {
          handedOver = true;
          await this.said(call, HANDED_OVER);
          yield { text: HANDED_OVER };
        } else if (value.type === "error") {
          await this.said(call, SORRY);
          yield { text: SORRY };
        }
      }
      if (signal.aborted) return;
      // A danger's rule lines replace the reply (or only the first was streamed): every one is said.
      const rules = await this.ruleLines(call, guestMessageId, { dropped, stored });
      if (dropped || !spoke) for (const line of rules) yield { text: ` ${line} ` };
      else for (const line of rules.slice(1)) yield { text: ` ${line} ` };
    } finally {
      // The turn goes on storing its reply when the voice stops listening (the guest talked over it).
      void (async () => {
        while (!(await reader.read()).done);
      })().catch(() => undefined);
    }
  }
}
