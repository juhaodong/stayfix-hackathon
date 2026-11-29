import { LockMode } from "@mikro-orm/core";
import { MESSAGE_ORDER } from "./message-order.js";
import { EntityManager } from "@mikro-orm/postgresql";
import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { FIXIE_MEMBER, ORGANISATION_ID } from "@stayfix/contracts";
import { guestLanguage } from "@stayfix/agents";
import type * as C from "@stayfix/contracts";
import { ApartmentFileSchema, AttachmentSchema, CaseSchema, ConversationMemberSchema, ConversationSchema, MessageSchema, PersonSchema, ReservationSchema, TicketSchema } from "../entities/index.js";
import { loadTeams } from "./people.js";
import { EventBus, makeEvent, type Uow } from "./event-bus.js";
import { createHash } from "node:crypto";
import { newId } from "./ids.js";
import { guestJoins, joinRoom, leaveRoom, roomOf, setAnswering } from "./room.js";
import { toConversationDto, toMessageDto } from "./mappers.js";
import { newFactsOnly } from "@stayfix/agents";
import { allSecrets } from "./access-codes.js";
import { maskSaidSecrets } from "./mask.js";

export interface NewMessage {
  role: C.MessageRole;
  text: string;
  /** Who reads it: the guest and the team, the team only, or one colleague (`privateTo`). */
  audience: C.MessageAudience;
  /** Who speaks, when it isn't the actor (Fixie). Staff actors are named automatically. */
  author?: C.RoomMember;
  /** Photos sent with it (guest app). Stored with the message, in the same transaction. */
  photos?: Photo[];
  /** A plan card Fixie sends with it. */
  parts?: C.MessagePart[];
  /** "update": Fixie's message about a change in the work. A rule line (below) too. */
  kind?: "update";
  /** The move's message: it closes no hand-over (carried on `message.received`). */
  move?: boolean;
  /** The domain event that caused it, for an update and the team's line of that event. */
  cause?: string;
  /** Fixie's reply: the round that wrote it. */
  round?: string;
  /** A line the rules wrote for the guest: delivered in the guest's language. */
  ruleLine?: boolean;
  /** The guest's message this one answers (Fixie's reply to a tapped answer). */
  answersMessageId?: string;
  /** To be read as written (safety instructions): never translated. */
  asWritten?: boolean;
  /** The values the system filled into this rule line: masked like numbers when it is translated. */
  filledValues?: string[];
  /** Quick replies under it: the times offered, the key's answers, "None of these work". */
  replies?: C.QuickReply[];
  /** When it was said, when the caller orders two lines in one moment (the move, then a colleague's note). */
  at?: Date;
  /** A colleague's reply sent in the guest's language: that language and their English original. */
  lang?: string;
  textEn?: string;
  /** The quick reply the guest tapped, checked by the caller against what the api offered. */
  chip?: C.GuestChip;
  /** a private exchange with Fixie, read only by this colleague (staff id). Implies `audience: "private"`. */
  privateTo?: string;
  /** The files Fixie's answer drew on: team-only, never in the guest's view. */
  sources?: C.MessageSource[];
  /** Sent by our automation (the booking confirmation, the check-in message), over this booking channel. */
  automation?: { channel: string };
  /** Said in a phone call: the line is "phone" and carries the call. */
  callId?: string;
}

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

export interface Photo {
  mediaType: string;
  data: Buffer;
}

/** What we accept as a photo: images only, up to 5 MB each (the guest app resizes before sending). */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const isPhotoType = (mediaType: string) => /^image\/(jpeg|png|webp|gif|heic|heif)$/.test(mediaType);

@Injectable()
export class ConversationsService {
  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
  ) {}

  /** The guest's conversation for this reservation and channel, or a new one. */
  async findOrStart(input: C.StartConversation, actor: C.Actor = { type: "guest" }): Promise<C.Conversation> {
    return this.bus.run(async ({ em, emit }) => {
      // Lock the reservation so two first messages don't start two conversations.
      await em.findOneOrFail(ReservationSchema, input.reservationId, { lockMode: LockMode.PESSIMISTIC_WRITE });
      const existing = await em.findOne(ConversationSchema, { reservation: input.reservationId, channel: input.channel }, { orderBy: { createdAt: "desc" } });
      if (existing) return toConversationDto(existing);
      const c = em.create(ConversationSchema, {
        id: newId("cnv"),
        reservation: input.reservationId,
        channel: input.channel,
        mode: "agent",
      });
      guestJoins(em, c);
      await em.flush();
      emit(makeEvent("conversation.started", actor, { conversationId: c.id, reservationId: input.reservationId }));
      return toConversationDto(c);
    });
  }

  async get(id: string, uow?: Uow): Promise<C.Conversation> {
    return toConversationDto(await (uow?.em ?? this.em.fork()).findOneOrFail(ConversationSchema, id));
  }

  /** A team case's conversation: it exists and has no guest in it. */
  async isTeamConversation(id: string): Promise<boolean> {
    const c = await this.em.fork().findOne(ConversationSchema, id);
    return !!c && !c.reservation;
  }

  /**
   * A conversation's messages. Never another colleague's private exchange with Fixie (the
   * entity's `notPrivate` filter); `viewer` (a staff id, with `includeInternal`) adds that colleague's
   * own private messages, and nobody else's.
   */
  async messages(conversationId: string, opts: { includeInternal: boolean; viewer?: string }): Promise<C.Message[]> {
    const own = opts.includeInternal && opts.viewer;
    const rows = await this.em.fork().find(
      MessageSchema,
      own
        ? { conversation: conversationId, $or: [{ audience: { $ne: "private" as const } }, { audience: "private" as const, privateTo: opts.viewer }] }
        : { conversation: conversationId, ...(opts.includeInternal ? {} : { audience: "everyone" as const }) },
      { orderBy: MESSAGE_ORDER, ...(own ? { filters: { notPrivate: false } } : {}) },
    );
    // The files Fixie quoted, by title: this is the team's read; the guest's delivery drops sources.
    const ids = [...new Set(rows.flatMap((m) => (m.sources ?? []).map((x) => x.fileId)))];
    const titles = new Map(ids.length ? (await this.em.fork().find(ApartmentFileSchema, { id: { $in: ids } }, { fields: ["id", "title"] })).map((f) => [f.id, f.title]) : []);
    return rows.map(toMessageDto).map((m) => (m.sources?.length ? { ...m, sources: m.sources.map((x) => ({ ...x, ...(titles.has(x.fileId) ? { title: titles.get(x.fileId)! } : {}) })) } : m));
  }

  /**
   * Fixie's team notes of one guest turn, held while the turn runs: at most one note per
   * turn, with the new facts of each merged in (`holdNotes` / `release`). Only Fixie's notes written
   * through `fixieNote` (the summary and what is new) are held, and only once their transaction has
   * committed; the hand-over line ("Fixie added Lena Meyer: …"), event lines and colleagues' notes
   * go out at once, as before.
   */
  private readonly held = new Map<string, { notes: string[]; actor: C.Actor }>();

  /** Hold the concierge's team notes in this conversation until the turn ends; returns the release. */
  holdNotes(conversationId: string): () => Promise<void> {
    if (this.held.has(conversationId)) return async () => undefined; // an outer turn already holds them
    this.held.set(conversationId, { notes: [], actor: { type: "agent", agentId: "concierge" } });
    return async () => {
      const h = this.held.get(conversationId);
      this.held.delete(conversationId);
      if (!h?.notes.length) return;
      // Each note was already cut to what is new against the notes before the turn; here each later
      // one keeps only what the turn's earlier notes did not say, and they go out as one line.
      const merged: string[] = [];
      for (const n of h.notes) {
        const line = merged.length ? newFactsOnly(n, merged) : n;
        if (line) merged.push(line);
      }
      // One note goes out as written; several are joined as sentences, the guest's language said once.
      let text = merged.length === 1 ? merged[0]! : merged.map((x) => x.trim().replace(/([^.!?…])$/, "$1.")).join(" ");
      let said = false;
      text = text.replace(/\s*Guest writes in [A-Z][\p{L}-]*(?: [A-Z][\p{L}-]*)*\./gu, (m) => (said ? "" : ((said = true), m))).trim();
      await this.post(conversationId, { role: "agent", text, audience: "team", author: FIXIE_MEMBER }, h.actor);
    };
  }

  /** Messages already stored for the chat become part of a phone call: the call says them. No event: the text is unchanged. */
  async joinCall(messageIds: string[], callId: string): Promise<void> {
    if (!messageIds.length) return;
    await this.em.fork().nativeUpdate(MessageSchema, { id: { $in: messageIds } }, { communicationType: "phone", callId });
  }

  /**
   * Fixie's team note (`fixieNote`): held while a concierge turn runs in this conversation, else
   * written now. A held note joins the turn's note only when its transaction commits, so a rolled-back
   * escalation leaves no note behind; a unit of work that cannot say when it commits writes it now.
   */
  async postFixieNote(conversationId: string, text: string, actor: C.Actor, uow?: Uow): Promise<void> {
    const hold = this.held.get(conversationId);
    const byConcierge = actor.type === "agent" && actor.agentId === "concierge";
    if (hold && byConcierge && (!uow || uow.afterCommit)) {
      // The turn may have ended before the commit (it never waits for it): then the note goes out on its own.
      const keep = () => {
        const h = this.held.get(conversationId);
        if (h) h.notes.push(text);
        else void this.post(conversationId, { role: "agent", text, audience: "team", author: FIXIE_MEMBER }, actor).catch(() => undefined);
      };
      if (uow) uow.afterCommit!(keep);
      else keep();
      return;
    }
    await this.post(conversationId, { role: "agent", text, audience: "team", author: FIXIE_MEMBER }, actor, uow);
  }

  /** The guest messages a round read, stored with them and where it read them: no event, bookkeeping for the next rounds' history. */
  async markRead(conversationId: string, ids: string[], round: string): Promise<void> {
    if (!ids.length) return;
    // With the place it read them: the conversation's highest `seq` at this moment, one statement.
    await this.em
      .fork()
      .getConnection()
      .execute(`update "message" set "round" = ?, "round_at" = (select max("seq") from "message" where "conversation_id" = ?) where "conversation_id" = ? and "role" = 'guest' and "id" in (${ids.map(() => "?").join(", ")})`, [round, conversationId, conversationId, ...ids]);
  }

  /**
   * The rule's own messages (a danger's safety text and who answers) belong to the round of the
   * guest message they answer, like a reply: the model's later history places that message before them.
   */
  async setReplyRound(conversationId: string, ids: string[], round: string): Promise<void> {
    if (!ids.length) return;
    await this.em
      .fork()
      .getConnection()
      .execute(`update "message" set "round" = ? where "conversation_id" = ? and "role" <> 'guest' and "id" in (${ids.map(() => "?").join(", ")})`, [round, conversationId, ...ids]);
  }

  /**
   * Conversations whose newest guest message no round read, stored since `since`, in conversations that
   * record rounds (what a process that stopped left unanswered).
   */
  async conversationsLeftUnread(since: Date): Promise<string[]> {
    const rows: { conversation_id: string }[] = await this.em.getConnection().execute(
      `select g.conversation_id from "message" g
        where g.role = 'guest' and g.round is null and g.created_at >= ?
          and g.created_at = (select max(n.created_at) from "message" n where n.conversation_id = g.conversation_id and n.role = 'guest')
          and exists (select 1 from "message" r where r.conversation_id = g.conversation_id and r.round is not null)`,
      [since],
    );
    return [...new Set(rows.map((r) => r.conversation_id))];
  }

  async post(conversationId: string, input: NewMessage, actor: C.Actor, uow?: Uow): Promise<C.Message> {
    return this.bus.within(uow, async ({ em, emit }) => {
      const conv = await em.findOneOrFail(ConversationSchema, conversationId);
      // A team case's conversation has no guest: everything said there is team-only.
      if (!conv.reservation && input.role === "guest") throw new BadRequestException(`Conversation ${conversationId} has no guest`);
      if (!conv.reservation && input.audience === "everyone") input = { ...input, audience: "team" };
      // A private exchange with Fixie is never for the guest, and private needs its reader.
      if (input.privateTo) input = { ...input, audience: "private" };
      else if (input.audience === "private") throw new BadRequestException("A private message needs its reader");
      const author = input.author ?? (actor.type === "staff" ? { id: actor.staffId, name: actor.name } : null);
      // Speaking in a room means being in it; asking Fixie privately is not speaking in the room.
      if (author && input.role !== "system" && !input.privateTo && (await joinRoom(em, conv, author))) {
        emit(makeEvent("conversation.members_changed", actor, { conversationId, memberId: author.id, memberName: author.name, joined: true }));
      }
      // A line said on a call is kept with its codes masked: the guest heard them, the record never holds them.
      if (input.callId) input = { ...input, text: maskSaidSecrets(input.text, await allSecrets(em)) };
      const messageId = newId("msg");
      const attachments: C.AttachmentRef[] = [];
      for (const photo of input.photos ?? []) {
        if (!isPhotoType(photo.mediaType) || photo.data.length > PHOTO_MAX_BYTES) throw new BadRequestException("Photos must be images up to 5 MB");
        const a = em.create(AttachmentSchema, { id: newId("att"), ownerKind: "message", ownerId: messageId, sha256: sha256(photo.data), mediaType: photo.mediaType, size: photo.data.length, data: photo.data });
        attachments.push({ id: a.id, mediaType: a.mediaType });
      }
      const m = em.create(MessageSchema, {
        id: messageId,
        conversation: conversationId,
        role: input.role,
        text: input.text,
        audience: input.audience,
        privateTo: input.privateTo ?? null,
        sources: input.sources?.length ? input.sources : null,
        parts: input.parts?.length ? input.parts : null,
        author,
        attachments: attachments.length ? attachments : null,
        kind: input.kind ?? null,
        cause: input.cause ?? null,
        round: input.round ?? null,
        ruleLine: input.kind === "update" || !!input.ruleLine,
        asWritten: !!input.asWritten,
        filledValues: input.filledValues?.length ? input.filledValues : null,
        replies: input.replies?.length ? input.replies : null,
        ...(input.at ? { createdAt: input.at } : {}),
        chip: input.chip ?? null,
        answersMessageId: input.answersMessageId ?? null,
        ...(input.automation ? { isAutomation: true, communicationType: input.automation.channel, sentBy: author?.name ?? null } : {}),
        ...(input.callId ? { communicationType: "phone", callId: input.callId } : {}),
        ...(input.lang && input.textEn ? { lang: input.lang, textEn: input.textEn } : {}),
      });
      await em.flush();
      emit(makeEvent("message.received", actor, { conversationId, messageId: m.id, role: input.role, audience: input.audience, internal: input.audience !== "everyone", ...(input.kind ? { kind: input.kind } : {}), ...(input.move ? { move: true } : {}), ...(input.privateTo ? { privateTo: input.privateTo } : {}) }));
      // The conversation's language is the one the guest writes, when their words say it clearly.
      if (input.role === "guest" && input.text.trim()) {
        const said = await em.find(MessageSchema, { conversation: conversationId, role: "guest" }, { orderBy: MESSAGE_ORDER, fields: ["text"] });
        const lang = guestLanguage(said.map((x) => x.text));
        if (lang && lang !== conv.language) {
          conv.language = lang;
          await em.flush();
          emit(makeEvent("conversation.language_changed", actor, { conversationId, language: lang }));
        }
      }
      return toMessageDto(m);
    });
  }

  /**
   * The language to speak with the guest: the one they write, else their profile's, else
   * English. A team conversation is English.
   */
  async languageOf(conversationId: string, uow?: Uow): Promise<string> {
    const c = await (uow?.em ?? this.em.fork()).findOne(ConversationSchema, conversationId, { populate: ["reservation"] });
    return c?.language ?? c?.reservation?.guest.preferredLanguage ?? "en";
  }

  /** What the guest is shown for a rule line, fixed when it is posted. Colleagues keep `text`. */
  async setGuestText(messageId: string, guestText: string): Promise<void> {
    await this.em.fork().nativeUpdate(MessageSchema, { id: messageId, guestText: null }, { guestText });
  }

  /** A message's English for colleagues, made once. Never touches what the guest reads. */
  async setTranslation(messageId: string, input: { lang: string; textEn: string }, actor: C.Actor): Promise<void> {
    await this.bus.run(async ({ em, emit }) => {
      const m = await em.findOneOrFail(MessageSchema, messageId, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (m.textEn) return;
      m.lang = input.lang;
      m.textEn = input.textEn;
      await em.flush();
      emit(makeEvent("message.translated", actor, { conversationId: m.conversation.id, messageId, role: m.role }));
    });
  }

  /**
   * Who may be added to the room: Fixie, someone already in it, a person of a team of the apartment's
   * manager or of the platform's Guest Communication, or whoever has a job on its case. Null: nobody by that id may join.
   */
  async joinable(conversationId: string, personId: string): Promise<C.RoomMember | null> {
    if (personId === FIXIE_MEMBER.id) return FIXIE_MEMBER;
    const em = this.em.fork();
    const person = await em.findOne(PersonSchema, personId, { fields: ["id", "name"] });
    if (!person) return null;
    const member = { id: person.id, name: person.name };
    if (await em.count(ConversationMemberSchema, { conversation: conversationId, staff: personId })) return member;
    const cases = await em.find(CaseSchema, { conversation: conversationId }, { populate: ["unit"], fields: ["id", "unit.manager"] });
    const conv = await em.findOne(ConversationSchema, conversationId, { populate: ["reservation.unit"], fields: ["reservation.unit.manager"] });
    const managers = new Set([...cases.map((c) => c.unit.manager.id), ...(conv?.reservation ? [conv.reservation.unit.manager.id] : [])]);
    const teams = await loadTeams(em);
    if (teams.some((t) => (managers.has(t.manager.id) || (t.kind === "guest_communication" && t.manager.id === ORGANISATION_ID)) && (t.people ?? []).some((p) => p.id === personId))) return member;
    if (cases.length && (await em.count(TicketSchema, { case: { $in: cases.map((c) => c.id) }, assignee: personId }))) return member;
    return null;
  }

  /** Add a colleague or Fixie to the room, or take them out. Idempotent. */
  async setMember(conversationId: string, member: C.RoomMember, joined: boolean, actor: C.Actor, uow?: Uow): Promise<C.Conversation> {
    return this.bus.within(uow, async ({ em, emit }) => {
      const c = await em.findOneOrFail(ConversationSchema, conversationId, { lockMode: LockMode.PESSIMISTIC_WRITE });
      const changed = joined ? await joinRoom(em, c, member) : leaveRoom(c, member.id);
      if (!changed) return toConversationDto(c);
      await em.flush();
      emit(makeEvent("conversation.members_changed", actor, { conversationId, memberId: member.id, memberName: member.name, joined }));
      return toConversationDto(c);
    });
  }

  /** A stored photo's bytes, for GET /attachments/:id and for the model. */
  async photo(id: string): Promise<Photo & { conversationId: string; audience: C.MessageAudience }> {
    const em = this.em.fork();
    const a = await em.findOne(AttachmentSchema, { id, ownerKind: "message" }, { populate: ["data"] });
    // The message it belongs to, private ones included: who may read it is the caller's check.
    const m = a && (await em.findOne(MessageSchema, a.ownerId, { fields: ["conversation", "audience"], filters: { notPrivate: false } }));
    if (!a || !m) throw new NotFoundException(`No attachment ${id}`);
    return { mediaType: a.mediaType, data: Buffer.from(a.data), conversationId: m.conversation.id, audience: m.audience };
  }

  async setMode(conversationId: string, input: C.SetConversationMode, actor: C.Actor, uow?: Uow): Promise<C.Conversation> {
    return this.bus.within(uow, async ({ em, emit }) => {
      const c = await em.findOneOrFail(ConversationSchema, conversationId, { lockMode: LockMode.PESSIMISTIC_WRITE });
      const from = c.mode;
      if (from === input.mode && roomOf(c).assigneeId === input.assigneeId) return toConversationDto(c);
      c.mode = input.mode;
      // Whoever answers the guest is in the room.
      if (input.mode !== "agent") {
        const joining = [...(actor.type === "staff" ? [{ id: actor.staffId, name: actor.name }] : []), ...(input.assigneeId && !(actor.type === "staff" && actor.staffId === input.assigneeId) ? [{ id: input.assigneeId, name: input.assigneeId }] : [])];
        for (const who of joining)
          if (await joinRoom(em, c, who)) emit(makeEvent("conversation.members_changed", actor, { conversationId, memberId: who.id, memberName: roomOf(c).members.find((m) => m.id === who.id)?.name ?? who.name, joined: true }));
        // Someone who is no colleague cannot answer the guest: never a room in a person's hands with nobody in it.
        if (input.assigneeId && !roomOf(c).members.some((m) => m.id === input.assigneeId)) throw new UnprocessableEntityException(`Who is ${input.assigneeId}? Pick a colleague.`);
      }
      setAnswering(c, input.mode === "agent" ? null : input.assigneeId);
      await em.flush();
      emit(makeEvent("conversation.mode_changed", actor, { conversationId, from, to: input.mode, assigneeId: input.assigneeId }));
      return toConversationDto(c);
    });
  }
}
