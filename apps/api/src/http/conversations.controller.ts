import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, Optional, Param, Patch, Post, Query, UnprocessableEntityException } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { CurrentActor } from "./actor.js";
import { parse } from "./zod.js";
import { Access } from "./access.js";
import { deliversIn } from "../translate/guest-delivery.js";
import { TranslationService } from "../translate/translation.service.js";

@Controller("conversations")
export class ConversationsController {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly workflow: CaseWorkflowService,
    @Optional() private readonly translations?: TranslationService,
  ) {}

  @Post()
  @Access.owns("reservation", "body:reservationId")
  start(@Body() body: unknown) {
    return this.conversations.findOrStart(parse(C.StartConversation, body));
  }

  @Get(":id")
  @Access.owns("conversation")
  async get(@Param("id") id: string): Promise<C.Conversation> {
    const conv = await this.conversations.get(id);
    // Whether "Translate to …" can work: no translator (no key, the offline demo), no action.
    const replyTranslation = !!conv.reservationId && !!conv.language && deliversIn(conv.language) && !!this.translations?.available;
    return { ...conv, ...(replyTranslation ? { replyTranslation } : {}) };
  }

  /**
   * `?internal=1` includes staff notes (ops console only), and the caller's own private exchanges with
   * Fixie; never another colleague's.
   */
  @Get(":id/messages")
  @Access.owns("conversation")
  messages(@Param("id") id: string, @CurrentActor() actor: C.Actor, @Query("internal") internal?: string) {
    return this.conversations.messages(id, { includeInternal: internal === "1", ...(actor.type === "staff" ? { viewer: actor.staffId } : {}) });
  }

  /** Staff messages from the ops console. Guest messages go through the chat endpoint. */
  @Post(":id/messages")
  @Access.owns("conversation")
  async post(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    const { text, english, audience } = parse(C.PostStaffMessage, body);
    const internal = audience !== "everyone";
    // A private question to Fixie: only the asker reads it and Fixie's answer. It answers no guest.
    if (audience === "private") {
      if (actor.type !== "staff") throw new ForbiddenException("Only a colleague asks Fixie privately");
      return this.conversations.post(id, { role: "staff", text, audience: "private", privateTo: actor.staffId }, actor);
    }
    // Two voices at once confuse the guest: when a person answers, the AI concierge steps back.
    const conv = await this.conversations.get(id);
    // A team case's conversation has no guest to answer: the line is team-only (the service makes sure).
    // Someone with a job of the case (a technician in the group) speaks in the group: Fixie keeps answering the guest.
    if (!internal && conv.reservationId && conv.mode === "agent" && !(await this.workflow.worksOnCase(id, actor))) {
      if (actor.type !== "staff") throw new ConflictException("Only a colleague can answer the guest");
      // Answering the guest is taking the work (their untaken guest-communication tickets).
      await this.workflow.answerGuest(id, { mode: "assisted", assigneeId: actor.staffId }, actor);
    }
    // A reply the colleague had translated: their English stays beside it for colleagues.
    const translated = english && !internal && conv.reservationId ? { lang: english.lang, textEn: english.text } : {};
    return this.conversations.post(id, { role: "staff", text, audience, ...translated }, actor);
  }

  /**
   * A colleague's reply in the guest's language, on their click only: the language the guest
   * writes when the guest app speaks it, never English. Translated for this reply only (never the
   * fixed-sentence cache) and checked like every translation the guest may see (numbers, language,
   * length). 422 when it cannot be translated: the box keeps their words.
   */
  @Post(":id/translate")
  @Access.owns("conversation")
  async translate(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor): Promise<C.TranslatedReply> {
    if (actor.type !== "staff") throw new ForbiddenException("Only a colleague translates a reply");
    const { text } = parse(C.TranslateReply, body);
    const conv = await this.conversations.get(id);
    const lang = conv.language;
    if (!conv.reservationId || !lang || !deliversIn(lang)) throw new ConflictException("This guest reads English");
    const out = await this.translations?.once(text, lang);
    if (!out) throw new UnprocessableEntityException("Could not translate");
    return { text: out, lang };
  }

  /**
   * The guest wrote after "is it fixed?" and a colleague read it: "It is not fixed" reopens
   * the job asked about, "It is fixed" closes the case. 409 when the question is no longer open.
   */
  @Post(":id/confirm-answer")
  @Access.owns("conversation")
  async confirmAnswer(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    const { answer, caseId } = parse(C.ConfirmAnswer, body);
    // The case the colleague looked at, and only if it is this conversation's (two open cases: never the other one).
    const done = await this.workflow.answerFromWords(caseId, answer, actor, id);
    if (!done) throw new ConflictException("The question is no longer open");
    return { outcome: done };
  }

  /** Add a colleague or Fixie to the room (no body: yourself). */
  @Post(":id/members")
  @Access.owns("conversation")
  async join(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    const self = actor.type === "staff" ? { id: actor.staffId, name: actor.name } : null;
    const asked = body && typeof body === "object" && "id" in body ? parse(C.InviteToRoom, body) : self;
    if (!asked) throw new ConflictException("Say who joins");
    const member = asked === self ? self : await this.conversations.joinable(id, asked.id);
    if (!member) throw new UnprocessableEntityException(`${asked.name} cannot be added to this case: pick someone of its teams.`);
    return this.conversations.setMember(id, member, true, actor);
  }

  @Delete(":id/members/:memberId")
  @Access.owns("conversation")
  async leave(@Param("id") id: string, @Param("memberId") memberId: string, @CurrentActor() actor: C.Actor) {
    const before = await this.conversations.get(id);
    const name = before.members.find((m) => m.id === memberId)?.name ?? memberId;
    // The person who was answering leaves: the AI concierge carries on, and what they took by
    // answering and have not started goes back to the team.
    if (before.mode !== "agent" && before.assigneeId === memberId) await this.workflow.answerGuest(id, { mode: "agent", assigneeId: null }, actor);
    return this.conversations.setMember(id, { id: memberId, name }, false, actor);
  }

  /** Take over (human / assisted) or hand back to the agent. */
  @Patch(":id/mode")
  @Access.owns("conversation")
  mode(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.workflow.answerGuest(id, parse(C.SetConversationMode, body), actor);
  }
}
