import { Injectable, Logger } from "@nestjs/common";
import { FIXIE_MEMBER, type Actor, type CallInfo, type CallUtterance } from "@stayfix/contracts";
import { AgentsService } from "../agents/agents.service.js";
import { ChatService } from "../chat/chat.service.js";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { EventBus, makeEvent } from "../domain/event-bus.js";
import type { CallConcierge, CallTranscript, Caller, RoundInput, RoundPiece } from "./ports.js";

const SYSTEM: Actor = { type: "system" };
const GUEST: Actor = { type: "guest" };
const CONCIERGE: Actor = { type: "agent", agentId: "concierge" };
const staffActor = (c: Caller): Actor => ({ type: "staff", staffId: c.id, name: c.name });

export const HANDED_OVER = "A colleague will join this call shortly. Please stay on the line.";
export const SORRY = "Sorry, I couldn't answer that just now. Could you say it again?";

/** The call on record: its lines are the conversation's messages (line "phone"), its moments are events, and the team gets a summary. */
@Injectable()
export class MessagesTranscript implements CallTranscript {
  private readonly log = new Logger("CallTranscript");

  constructor(
    private readonly conversations: ConversationsService,
    private readonly workflow: CaseWorkflowService,
    private readonly bus: EventBus,
    private readonly agents: AgentsService,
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
    const durationS = Math.max(0, Math.round((Date.parse(call.endedAt ?? call.startedAt) - Date.parse(call.startedAt)) / 1000));
    await this.bus.run(async ({ emit }) =>
      emit(makeEvent("call.ended", SYSTEM, { conversationId: call.conversationId, callId: call.id, durationS, reason: call.endReason ?? "dropped" })),
    );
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
    const out = await this.agents.mastra.getAgent("callSummarizer").generate([{ role: "user", content: transcript }], { abortSignal: AbortSignal.timeout(20_000) });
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
  constructor(private readonly chat: ChatService) {}

  async *round({ call, utterance }: RoundInput, signal: AbortSignal): AsyncIterable<RoundPiece> {
    const reader = this.chat.turn(call.conversationId, utterance.text, [], undefined, { callId: call.id }).getReader();
    let handedOver = false;
    try {
      while (!signal.aborted) {
        const { done, value } = await reader.read();
        if (done) return;
        if (value.type === "text-delta") yield { text: value.delta };
        else if (value.type === "text-end") yield { text: " " };
        else if (value.type === "data-activity") yield { busy: (value.data as { label: string }).label };
        else if (value.type === "data-handoff" && !handedOver) {
          handedOver = true;
          yield { text: HANDED_OVER };
        } else if (value.type === "error") yield { text: SORRY };
      }
    } finally {
      // The turn goes on storing its reply when the voice stops listening (the guest talked over it).
      void (async () => {
        while (!(await reader.read()).done);
      })().catch(() => undefined);
    }
  }
}
