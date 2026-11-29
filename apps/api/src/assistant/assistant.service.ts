import { Injectable, Logger, Optional } from "@nestjs/common";
import { turnOptions } from "../agents/turn-options.js";
import { toAISdkStream } from "@mastra/ai-sdk";
import { EventEmitter2, OnEvent } from "@nestjs/event-emitter";
import { askerContext, type AssistantAsker, type PlaybookStats } from "@stayfix/agents";
import { getPlaybook } from "@stayfix/playbook";
import { FIXIE_MEMBER, PlaybookDetail, type Actor, type BoardQuery, type DomainEvent, type FixieActivity } from "@stayfix/contracts";
import { ConversationsService } from "../domain/conversations.service.js";
import { DOMAIN_EVENT } from "../domain/event-bus.js";
import { convertToModelMessages, createUIMessageStream, type ModelMessage, type UIMessage, type UIMessageChunk } from "ai";
import { AgentsService } from "../agents/agents.service.js";
import { NOW_RULE, nowText } from "../agents/local-times.js";
import { withoutClockAsides } from "../dispatcher/reason.js";
import { timeZoneOf } from "../domain/time.js";
import { AccessService, type Partner } from "../http/access.js";
import { ApartmentsService } from "../read/apartments.service.js";
import { JobViewService } from "../read/job-view.js";
import { AssistantFactsService, collectRefs, type AssistantRef } from "../read/assistant-facts.service.js";
import { RoomFactsService } from "../read/room-facts.service.js";
import { FIXIE_ACTIVITY } from "./fixie-activity.js";

const TIMEOUT_MS = 60_000;

/** What the person is looking at in the ops console, so "this ticket" and "this guest" mean something. */
export interface PageContext {
  path: string;
  ticketKey?: string;
  conversationId?: string;
  apartmentCode?: string;
  /** A playbook's page: Fixie's playbook tools are bound to it; the step chosen on it. */
  playbookId?: string;
  playbookStep?: string;
}

const ACTIVITY: Record<string, string> = {
  find_tickets: "Looking up tickets…",
  get_ticket: "Reading the ticket…",
  get_apartment: "Checking the apartment…",
  list_apartments: "Checking apartments…",
  read_playbook: "Reading the playbook…",
  find_case: "Reading the case…",
  open_promises: "Checking what we promised…",
  what_waits: "Reading the board…",
  playbook_stats: "Counting the playbook's cases…",
  draft_playbook_change: "Writing the draft…",
};

/**
 * Ask Fixie in the ops console (the global side panel): the read-only ops assistant, told what
 * page the person is on. The client keeps the conversation; nothing is stored.
 */
@Injectable()
export class AssistantService {
  private readonly log = new Logger(AssistantService.name);

  constructor(
    private readonly agents: AgentsService,
    private readonly board: JobViewService,
    private readonly rooms: RoomFactsService,
    private readonly apartments: ApartmentsService,
    private readonly conversations: ConversationsService,
    @Optional() private readonly access?: AccessService,
    @Optional() private readonly facts?: AssistantFactsService,
    @Optional() private readonly emitter?: EventEmitter2,
  ) {}

  /**
   * Says on the staff stream what Fixie is doing with a question asked in a room; with
   * `answered`, which message is the answer (Fixie writes other team-only lines in a room too).
   */
  private signal(conversationId: string, messageId: string, state: FixieActivity["state"], answerId?: string, privateTo?: string, audience?: FixieActivity["audience"]): void {
    const activity: FixieActivity = { conversationId, messageId, state, ...(answerId ? { answerId } : {}), ...(privateTo ? { privateTo } : {}), ...(audience ? { audience } : {}), at: new Date().toISOString() };
    this.emitter?.emit(FIXIE_ACTIVITY, activity);
  }

  /** The page's playbook in one sentence of numbers (no model needed). */
  private async playbookLine(playbookId: string): Promise<string | null> {
    if (!getPlaybook(playbookId) || !this.agents.deps.ops.playbookStats) return null;
    const s = await this.agents.deps.ops.playbookStats(playbookId, { channel: "console" });
    return "ok" in s ? null : statsLine(s);
  }

  /** A partner's person: the managers whose apartments alone Fixie may talk about; null for everyone else. */
  private async partnerOf(actor: Actor): Promise<Partner> {
    return actor.type === "staff" && this.access ? this.access.partnerOf(actor.staffId) : null;
  }

  /**
   * `board`: the board the console shows the caller (its manager and team). The managers Fixie may
   * read about are derived here, from the caller; the board's manager only narrows them, never
   * widens them.
   */
  chat(messages: UIMessage[], page: PageContext | undefined, actor: Actor, board: Pick<BoardQuery, "manager" | "team"> = {}): ReadableStream<UIMessageChunk> {
    return createUIMessageStream({
      execute: async ({ writer }) => {
        if (!this.agents.hasModel) {
          const id = `txt_${Date.now()}`;
          // On a playbook's page the fixed numbers still answer; editing works by hand.
          const stats = page?.playbookId ? await this.playbookLine(page.playbookId).catch(() => null) : null;
          writer.write({ type: "start" });
          writer.write({ type: "text-start", id });
          writer.write({ type: "text-delta", id, delta: stats ?? "The AI isn't configured on this server, so I can only point you to the board, Cases and Apartments for now." });
          writer.write({ type: "text-end", id });
          writer.write({ type: "finish" });
          return;
        }
        const partner = await this.partnerOf(actor);
        const asker: AssistantAsker = {
          channel: "console",
          ...(actor.type === "staff" ? { staffId: actor.staffId, name: actor.name } : {}),
          ...(board.team ? { team: board.team } : {}),
          ...scopeOf(partner, board.manager),
          ...(page?.playbookId && getPlaybook(page.playbookId) ? { playbook: { id: page.playbookId, ...(page.playbookStep ? { step: page.playbookStep } : {}) } } : {}),
          ...(page?.conversationId ? { conversationId: page.conversationId } : {}),
        };
        const note = await this.contextNote(page, actor, partner, "console");
        const history = await convertToModelMessages(messages.map(({ id: _id, ...m }) => m));
        const output = await this.agents.mastra.getAgent("assistant").stream([note, ...history], {
          maxSteps: 8,
          abortSignal: AbortSignal.timeout(TIMEOUT_MS),
          ...turnOptions(),
          // One context: the asker for the case tools and, from it, the viewer for the scoped ops tools.
          requestContext: askerContext(asker),
        });
        const ui = toAISdkStream(output, {
          from: "agent",
          version: "v7",
          onError: (err) => {
            this.log.warn(`assistant failed: ${String(err).slice(0, 200)}`);
            return "Sorry, I couldn't answer that just now. Try again in a moment.";
          },
        }) as ReadableStream<UIMessageChunk>;
        // Staff may see that tools ran; a plain label helps while it works.
        const reader = ui.getReader();
        let last = "";
        // What the tools named, and the answer's words: the references are carried after the answer.
        const named = collectRefs([]);
        let said = "";
        let finish: UIMessageChunk | null = null;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if ((value.type === "tool-input-start" || value.type === "tool-input-available") && "toolName" in value) {
            const label = ACTIVITY[String(value.toolName)] ?? "Looking it up…";
            if (label !== last) writer.write({ type: "data-activity", data: { label }, transient: true });
            last = label;
          }
          if (value.type === "tool-output-available") collectRefs(value.output, named);
          if (value.type === "text-delta") said += value.delta;
          // The finish waits until the references are written: they belong to this message.
          if (value.type === "finish") {
            finish = value;
            continue;
          }
          writer.write(value);
        }
        const refs: AssistantRef[] = this.facts ? await this.facts.references(said, named, asker).catch(() => []) : [];
        if (refs.length) writer.write({ type: "data-references", data: { refs } });
        if (finish) writer.write(finish);
      },
    });
  }

  /**
   * Fixie in a room, three ways:
   * - **private**: a colleague's question in "Only you" (`privateTo`). Fixie answers that colleague alone;
   *   the answer is stored with them as its only reader, like the question.
   * - **group**: a colleague's message to everyone with @Fixie. Fixie answers in the group, where the
   *   guest reads it too, so it answers guest-safe: from what everyone in the group has already read,
   *   with no tools (no amounts, internal reasons, surnames, contacts or door codes can come in).
   *   Without the model it says so to the asker privately, not to the guest.
   * - **team**: a team note with @Fixie (the Work drawer). Fixie answers team-only, as before.
   */
  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async onMessage(e: DomainEvent): Promise<void> {
    if (e.type !== "message.received" || e.role !== "staff" || e.actor.type !== "staff") return;
    // Cleaners and technicians never run Fixie: its tools see the whole organisation.
    if (await this.access?.isExternal(e.actor.staffId)) return;
    const privateTo = e.privateTo;
    const mode: "private" | "group" | "team" = privateTo ? "private" : e.internal ? "team" : "group";
    // Whether the asker was told Fixie is working: then they are also told how that ended.
    let working = false;
    // Without the model Fixie answers a group question to the asker only: the guest sees no typing.
    const reads = mode === "group" && !this.agents.hasModel ? "private" : mode;
    try {
      const thread = await this.conversations.messages(e.conversationId, { includeInternal: true, ...(privateTo ? { viewer: privateTo } : {}) });
      const asked = thread.find((m) => m.id === e.messageId);
      if (!asked) return;
      if (mode !== "private" && !/@fixie\b/i.test(asked.text)) return;
      working = true;
      this.signal(e.conversationId, e.messageId, "thinking", undefined, privateTo, reads);
      const fixie: Actor = { type: "agent", agentId: "fixie" };
      const asker = e.actor.staffId;
      const say = (text: string, to: "group" | "team" | "asker" = mode === "private" ? "asker" : mode) =>
        this.conversations.post(
          e.conversationId,
          { role: "agent", text, audience: to === "group" ? "everyone" : "team", author: FIXIE_MEMBER, ...(to === "asker" ? { privateTo: privateTo ?? asker } : {}) },
          fixie,
        );
      const done = (answerId: string) => this.signal(e.conversationId, e.messageId, "answered", answerId, privateTo, reads);
      if (!this.agents.hasModel) {
        // Never a line to the guest about the server: in the group, Fixie tells only the asker.
        const answer = await say(mode === "group" ? "I can't answer in the group without the AI model. Ask me in Only you, or see Work." : "I can't answer here without the AI model. The board and the case page have the facts.", mode === "group" ? "asker" : undefined);
        done(answer.id);
        return;
      }
      if (mode === "group") {
        // What everyone in the group has read, and nothing else: no team notes, no private exchanges, no tools.
        const said = thread
          .filter((m) => m.audience === "everyone")
          .slice(-20)
          .map((m) => `${m.role === "guest" ? "Guest" : m.role === "agent" ? "Fixie" : m.role === "system" ? "StayFix" : (m.author?.name.split(" ")[0] ?? "A colleague")}: ${m.text}`)
          .join("\n");
        // What the guest's app already shows about the work (the status line, the work's event lines): shared facts, safe to say.
        const shown = await this.rooms.guestFacts(e.conversationId).catch(() => []);
        const out = await this.agents.mastra.getAgent("assistant").generate(
          [
            {
              role: "system",
              content:
                "You are Fixie, in a guest's group chat with the team. Everyone reads your answer, the guest included. Answer only from the chat and what the guest's app shows below; a time listed there is a booked time you may share. Never give amounts or prices, internal reasons, team names, surnames, phone numbers or e-mail addresses, door codes or Wi-Fi passwords, and never promise a time or a visit that is not listed there. Plain English, short, no exclamation marks. If neither says it, say a colleague will look into it.",
            },
            { role: "user", content: `The group chat so far:\n${said}${shown.length ? `\n\nWhat the guest's app shows about the work now:\n${shown.join("\n")}` : ""}\n\nAnswer the last message addressed to you (@Fixie).` },
          ],
          { maxSteps: 1, toolChoice: "none", abortSignal: AbortSignal.timeout(TIMEOUT_MS), ...turnOptions() },
        );
        const answer = await say(withoutClockAsides(out.text, { now: new Date(), timeZone: timeZoneOf("Berlin") }).trim() || "A colleague will look into it.");
        done(answer.id);
        return;
      }
      // In a room, Fixie answers within the room's manager when it is a partner's, whoever asks.
      const partner = this.access ? await this.access.roomPartner(e.conversationId) : null;
      const note = await this.contextNote({ path: `/cases/${e.conversationId}`, conversationId: e.conversationId }, e.actor, partner, "room");
      const team = await this.conversations.isTeamConversation(e.conversationId);
      const transcript = thread
        .slice(-20)
        .map((m) => `${m.role === "guest" ? "Guest" : (m.author?.name ?? (m.role === "agent" ? "Concierge (AI)" : m.role))}${m.privateTo ? " (only you and Fixie)" : m.audience !== "everyone" ? " (team only)" : ""}: ${m.text}`)
        .join("\n");
      const whoReads = mode === "private" ? `Your answer is only for ${e.actor.name}: nobody else sees it, not the guest, not other colleagues.` : "Your answer is team-only: the guest can't see it.";
      const question = [
        note,
        {
          role: "user" as const,
          content: `${team ? "You are in the room of a problem a team found; there is no guest in it." : "You are in this guest's room with the team."} ${whoReads} Keep it to a few lines.\n\nThe room so far:\n${transcript}\n\nAnswer the last message addressed to you.`,
        },
      ];
      const assistant = this.agents.mastra.getAgent("assistant");
      // One deadline for the answer and its fallback turn.
      const deadline = Date.now() + TIMEOUT_MS;
      const left = () => AbortSignal.timeout(Math.max(1, deadline - Date.now()));
      const out = await assistant.generate(question, { maxSteps: 8, abortSignal: left(), ...turnOptions(), requestContext: askerContext({ channel: "room", staffId: e.actor.staffId, name: e.actor.name, conversationId: e.conversationId, ...scopeOf(partner) }) });
      // Some models end on a tool result with no words: one more turn, tools off, answers from what the tools found.
      const text = out.text.trim()
        ? out.text
        : await assistant
            .generate([...question, ...(out.response?.messages ?? [])], { maxSteps: 1, toolChoice: "none", abortSignal: left(), ...turnOptions() })
            .then((again) => again.text)
            .catch(() => "");
      // A model's words: no aside about its own clock.
      const answer = await say(withoutClockAsides(text, { now: new Date(), timeZone: timeZoneOf("Berlin") }).trim() || "I couldn't find anything useful on that.");
      done(answer.id);
    } catch (err) {
      this.log.warn(`Fixie couldn't answer in ${e.conversationId}: ${String(err).slice(0, 200)}`);
      // No answer will come: the asker stops being told Fixie is thinking and is told so.
      if (working) this.signal(e.conversationId, e.messageId, "failed", undefined, privateTo, reads);
    }
  }

  /** Who is asking, where they are, and the thing on screen, so short questions work. */
  private async contextNote(page: PageContext | undefined, actor: Actor, partner: Partner = null, channel: "console" | "room" = "console"): Promise<ModelMessage> {
    const who = actor.type === "staff" ? actor.name : "a colleague";
    const lines = [
      channel === "console"
        ? `This conversation is in the StayFix ops console side panel, with ${who}. Answer in Markdown (short, bullets fine).`
        : `This conversation is in a case's room in the StayFix ops console, with ${who}. Answer in Markdown (short).`,
      // in the side panel every ticket, apartment and case named can be opened from the answer; a
      // room's answer is a team note with no links. Neither gives click advice.
      channel === "console"
        ? "Where you are asked: the ops console's side panel. The person can open every ticket, apartment and case you name; never tell them where to click or which buttons to use. End when the facts end."
        : "Where you are asked: a team-only note in a case's room in the ops console. Never tell them where to click or which buttons to use. End when the facts end.",
      // Local, never ISO: a model reads ISO in UTC and said 18:08 for 19:08.
      `Now: ${nowText(null)}. ${NOW_RULE}`,
      page ? `They are on ${page.path}.` : null,
    ];
    // A partner's person: only what is theirs is described (another manager's page is as if not there).
    const mine = async (kind: "ticket" | "conversation", id: string | undefined) => !!id && (!this.access || (await this.access.visible(partner, kind, id)));
    try {
      if (page?.ticketKey && (await mine("ticket", page.ticketKey))) {
        const t = await this.board.detail(page.ticketKey);
        lines.push(`On screen: ticket ${t.key} "${t.title}" (${t.status}, ${t.priority}, ${t.owner?.name ?? t.team}${t.assignee ? `, ${t.assignee}` : ""}) at ${t.place.label}. "This ticket" means ${t.key}.`);
      }
      const conversationId = (await mine("conversation", page?.conversationId)) ? page?.conversationId : undefined;
      const teamRoom = conversationId ? await this.board.teamRoom(conversationId) : null;
      if (teamRoom) {
        lines.push(
          `On screen: a team case (no guest), "${teamRoom.summary}" (${teamRoom.status}) at ${teamRoom.place}; tickets ${teamRoom.tickets.map((t) => `${t.key} "${t.title}" (${t.status}, ${t.owner?.name ?? t.team}${t.assignee ? `, ${t.assignee}` : ""})`).join("; ") || "none"}. "This case" means this one.`,
        );
      } else if (conversationId) {
        const d = await this.rooms.of(conversationId);
        const v = d.view;
        lines.push(
          `On screen: the conversation with ${v.guest.name} (${v.unit.code})${v.case ? `, case "${v.case.summary}" (${v.case.status})` : ""}; tickets ${d.tickets.map((t) => t.key).join(", ") || "none"}. "This guest/case" means this one.`,
        );
      }
      const pb = page?.playbookId ? getPlaybook(page.playbookId) : undefined;
      if (pb) lines.push(`On screen: the playbook "${pb.title}"${page?.playbookStep ? `, the step "${page.playbookStep}" chosen` : ""}. "This playbook" means it; playbook_stats and draft_playbook_change are about it.`);
      if (page?.apartmentCode && (!partner || partner.includes((await this.access?.unitManagerByCode(page.apartmentCode)) ?? ""))) {
        const a = await this.apartments.detail(page.apartmentCode);
        lines.push(`On screen: apartment ${a.code} (${a.name}), managed by ${a.manager.name}, owner ${a.owner.name}. "This apartment" means ${a.code}.`);
      }
    } catch {
      // A stale page (e.g. after a demo reset) just means less context.
    }
    return { role: "system", content: lines.filter(Boolean).join("\n") };
  }
}

/** The playbook's numbers in one sentence, for Fixie without a model. */
const FlowCounts = PlaybookDetail.shape.flowStats.unwrap();
function statsLine(s: PlaybookStats): string {
  // Read through the flow's own schema: a renamed field fails here, not as a half sentence.
  const parsed = FlowCounts.safeParse(s.flow);
  const f = parsed.success ? parsed.data : null;
  const tried = f?.total ? ` The steps worked in ${f.worked ?? 0} of ${f.total}; ${f.stillNotWorking ?? 0} still did not work and ${f.askedForPerson ?? 0} asked for a person.` : "";
  const from = s.sources.length ? ` From ${s.sources.slice(0, 6).map((c) => c.key).join(", ")}.` : "";
  return `${s.title}: used in ${s.casesLast30Days} ${s.casesLast30Days === 1 ? "case" : "cases"} in the last 30 days.${tried}${from} Without the AI on this server I can only give these numbers; Edit changes the playbook by hand.`;
}

/**
 * The managers an asker may hear about: the server's (a partner's managers, or every
 * manager), narrowed by the board's manager when one is given and allowed; a board manager outside a
 * partner's own is ignored (it never widens).
 */
export function scopeOf(partner: Partner, boardManager?: string): Pick<AssistantAsker, "managers" | "manager"> {
  if (partner) {
    const narrowed = boardManager && partner.includes(boardManager) ? [boardManager] : [...partner];
    return { managers: narrowed, ...(narrowed.length === 1 ? { manager: narrowed[0] } : {}) };
  }
  return boardManager ? { managers: [boardManager], manager: boardManager } : {};
}
