import { PLACE_POPULATE, guestUnitOf, resolvedOf, addressOf, lockIdsOf } from "./places.js";
import { OFF_STATES, staysNow } from "./stays.js";
import { currentSecret, noteGivenToStay, issueGuestCode } from "./access-codes.js";
import { CODE_SLOT } from "./code-slots.js";
import { timeZoneOf } from "./time.js";
import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import { BadRequestException, ConflictException, forwardRef, Inject, Injectable, Optional, UnprocessableEntityException } from "@nestjs/common";
import { OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import type * as C from "@stayfix/contracts";
import { CaseSchema, MessageSchema, ReservationSchema, TicketSchema, UnitBlockSchema, UnitSchema, type Unit } from "../entities/index.js";
import { CaseWorkflowService } from "./case-workflow.service.js";
import { CasesService } from "./cases.service.js";
import { ConversationsService } from "./conversations.service.js";
import { EventBus, makeEvent, type Uow } from "./event-bus.js";
import { scopeUnitIds, TicketsService } from "./tickets.service.js";
export { endedByMove } from "./moves.js";



/** Words that agree and nothing more (with thanks and praise), in the languages the playbooks carry (en, de, fr, es, it). */
const AGREE = new Set(
  ("yes yeah yep yup ok okay sure please thanks thank you great perfect fine good sounds lovely wonderful awesome cool nice super will do " +
    "ja gerne danke bitte gut klar prima toll schön wunderbar perfekt sehr das wäre wär passt " +
    "oui merci parfait d accord bien sí si gracias vale perfecto grazie va bene perfetto").split(" "),
);
/**
 * A question word or particle in those languages, as a whole word (Unicode letters): then it asks
 * something. Not "will": "Ok, will do" agrees, and "Will you be there" asks by its other words.
 */
const ASKS = /[?]|(?<![\p{L}])(?:what|when|where|how|which|who|why|can|could|would|may|wann|wo|wie|was|welche|können|kann|könnten|dürfen|ob|quand|où|comment|cuándo|dónde|cómo|quando|dove|come)(?![\p{L}])/iu;

/**
 * The guest's message asks for something beyond yes or no. When in doubt it does: only a
 * short plain agreement ("Yes please, thank you!", "OK 👍", "Ja bitte, das wäre super")
 * counts as answered by the move's message: emoji, punctuation and thanks are stripped first, then
 * every word must agree. Anything else ("yes please, can we get there around 1pm?", "Wann können
 * wir rein") still waits for a person. Pure.
 */
export function asksBeyondYesNo(text: string): boolean {
  // Emoji with their skin tones, flags and joiners ("OK 👍🏻", "🙏🏼") say nothing more.
  const t = text.replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u{FE0F}\u{200D}\u{E0020}-\u{E007F}]/gu, "").trim();
  if (!t) return false;
  if (ASKS.test(t) || /\d/.test(t)) return true;
  const words = t.toLowerCase().split(/[\s\p{P}]+/u).filter(Boolean);
  return words.length > 6 || !words.every((w) => AGREE.has(w));
}

/** The guest's status line after a move (under the "You've moved" headline): the new apartment's name, never the address again. */
export const movedLine = (apartment: string) => `Your new apartment is ${apartment}. The address and how to get in are in the chat.`;

/**
 * When the fix won't come in time, move the guest: a free apartment of the same manager in the same city with
 * room for everyone, for the rest of the stay. The reservation moves, the guest gets the new
 * address and access in the chat, the case is resolved for the guest, and the repair tickets stay
 * with the old apartment (the next guest still needs it fixed).
 */
/**
 * A move out of a case whose work never opened: the escalation it opens is "the steps did not
 * help" after one round, the same facts the concierge reports for a "still not working", so the
 * playbook's rules open the same jobs; the note tells the team why the work opened at the move.
 */
const MOVED_BEFORE_ESCALATION_ROUNDS = 1;
export const MOVED_BEFORE_ESCALATION_NOTE = "The guest is moving out before the repair was asked for. The apartment's problem stays.";

@Injectable()
export class RelocationService {
  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
    private readonly cases: CasesService,
    private readonly conversations: ConversationsService,
    private readonly tickets: TicketsService,
    // Lazily: the workflow imports this file too (endedByMove).
    @Optional() @Inject(forwardRef(() => CaseWorkflowService)) private readonly workflow?: CaseWorkflowService,
  ) {}

  /** Free apartments for this case's guest, best first: no open issues, same building, closest in size. */
  async options(caseId: string, now = new Date(), em: EntityManager = this.em.fork()): Promise<C.RelocationOption[]> {
    const c = await em.findOneOrFail(CaseSchema, caseId, { populate: ["reservation", "unit", "unit.building"] });
    const r = c.reservation;
    if (!r) return []; // a team case has no guest to move
    const from = c.unit;
    // Same city and the same manager: a partner's guest moves within the partner's apartments.
    const candidates = await em.find(
      UnitSchema,
      { city: from.city, manager: from.manager.id, id: { $ne: from.id }, maxOccupancy: { $gte: r.guest.composition.numberOfGuests } },
      { populate: ["building"] },
    );
    const busy = await em.find(ReservationSchema, {
      unit: { $in: candidates.map((u) => u.id) },
      lifecycleState: { $nin: OFF_STATES },
      checkInAt: { $lt: r.checkOutAt },
      checkOutAt: { $gt: now },
    });
    const taken = new Set(busy.map((b) => b.unit.id));
    // Days an apartment cannot be used that overlap the rest of the stay: it is not free either.
    const tz = timeZoneOf(from.city);
    const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d);
    const lastNight = day(new Date(r.checkOutAt.getTime() - 1));
    const blocked = await em.find(UnitBlockSchema, { unit: { $in: candidates.map((u) => u.id) }, removedAt: null, fromDay: { $lte: lastNight }, toDay: { $gte: day(now) } });
    for (const b of blocked) taken.add(b.unit.id);
    const open = await em.find(TicketSchema, { status: { $in: [...OPEN_TICKET_STATUSES] } });
    const issues = (u: Unit) => open.filter((t) => scopeUnitIds(t.scope).includes(u.id)).length;
    return candidates
      .filter((u) => !taken.has(u.id))
      .map((u) => ({
        unitId: u.id,
        code: u.idReference,
        name: u.name,
        address: u.building.address,
        bedrooms: u.bedrooms,
        maxGuests: u.maxOccupancy,
        sameBuilding: u.building.id === from.building.id,
        openIssues: issues(u),
      }))
      .sort((a, b) => a.openIssues - b.openIssues || Number(b.sameBuilding) - Number(a.sameBuilding) || Math.abs(a.bedrooms - from.bedrooms) - Math.abs(b.bedrooms - from.bedrooms));
  }

  async relocate(caseId: string, input: C.Relocate, actor: C.Actor, uow?: Uow, now = new Date()): Promise<{ case: C.Case; option: C.RelocationOption }> {
    return this.bus.within(uow, async (uow) => {
      const { em, emit } = uow;
      // One lock order with a refund's send: the stay first, then the case.
      const stayId = (await em.fork().findOne(CaseSchema, caseId, { fields: ["reservation"] }))?.reservation?.id;
      if (stayId) await em.findOne(ReservationSchema, stayId, { lockMode: LockMode.PESSIMISTIC_WRITE });
      const c = await em.findOneOrFail(CaseSchema, caseId, { populate: ["reservation", "unit", "conversation"], lockMode: LockMode.PESSIMISTIC_WRITE });
      if (c.status === "resolved" || c.status === "closed") throw new ConflictException("This case is already closed");
      if (!c.reservation) throw new BadRequestException("This case has no guest to move");
      const r = await em.findOneOrFail(ReservationSchema, c.reservation.id, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!staysNow(r, now)) throw new UnprocessableEntityException("This guest isn't staying now: only a guest in house can be moved");
      const option = (await this.options(caseId, now, em)).find((o) => o.unitId === input.unitId);
      if (!option) throw new ConflictException("That apartment isn't free for the rest of this stay any more");
      const to = await em.findOneOrFail(UnitSchema, input.unitId, { populate: PLACE_POPULATE });
      const fromUnitId = r.unit.id;
      // The apartment's problem stays when its guest leaves: a problem moved away from while the
      // guest was still trying the steps never reached the team, so its work opens now, for the old
      // apartment, before the move releases the guest-facing part ("still not working, can we move?").
      if (this.workflow && c.kind === "problem" && c.playbookId && (c.status === "triage" || c.status === "self_serve")) {
        await this.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: MOVED_BEFORE_ESCALATION_ROUNDS, guestRequestedHuman: false, note: MOVED_BEFORE_ESCALATION_NOTE }, actor, now, uow);
      }

      r.unit = to;
      await em.flush();
      emit(makeEvent("reservation.relocated", actor, { reservationId: r.id, caseId: c.id, conversationId: c.conversation.id, fromUnitId, toUnitId: to.id }));

      // Everything the guest needs to get in, in the chat (they're in house: the code is theirs to have).
      // The message holds the codes' slots; the access log says they were posted, never what.
      const code = (await issueGuestCode(em, { reservationId: r.id, locks: lockIdsOf(to), from: now, until: r.checkOutAt })) ?? (await currentSecret(em, to.id, "door", now));
      const wifiPassword = (await currentSecret(em, to.id, "wifi", now)) ?? "";
      const slots = { door: code ? CODE_SLOT.door : null, wifi: wifiPassword ? CODE_SLOT.wifi : "" };
      const getIn = guestUnitOf(to, slots).access.instructions;
      const ssid = resolvedOf(to).wifi?.ssid ?? "";
      const given = { unitId: to.id, reservationId: r.id, reservationCode: r.externalId, how: "move" as const, at: now };
      if (code) await noteGivenToStay(em, { ...given, which: "door" });
      if (wifiPassword) await noteGivenToStay(em, { ...given, which: "wifi" });
      const first = r.guest.firstName;
      const lines = [
        `${first}, we've moved you to a free apartment for the rest of your stay:`,
        `${to.name}, ${addressOf(to)}${to.floor != null ? `, floor ${to.floor}` : ""}.`,
        `Getting in:\n${getIn}${slots.door ? `\nYour code: **${slots.door}**.` : ""}`,
        `Wi-Fi: ${ssid} / ${slots.wifi}`,
        ...(input.note?.trim() ? [] : ["Take your time packing. If you need a hand or a taxi, just write here."]),
      ];
      const role = actor.type === "staff" ? "staff" : "agent";
      // The guest asked something beyond yes or no and nobody answered it yet: the move's message is a
      // fact (an update) and answers nobody, so the question still waits for a person.
      const visible = await em.find(MessageSchema, { conversation: c.conversation.id, audience: "everyone", role: { $ne: "system" } }, { orderBy: { createdAt: "asc" } });
      const lastAnswer = visible.findLastIndex((m) => m.role !== "guest" && m.kind !== "update");
      const open = visible.slice(lastAnswer + 1).filter((m) => m.role === "guest");
      const asked = open.some((m) => asksBeyondYesNo(m.text));
      // A template with values: every value the system knows (the name, the apartment, the
      // address, the codes, the Wi-Fi) is masked when it is translated, so the sentence is a fixed one
      // (cached, warm, no personal data) and each value comes back byte for byte. A code written inside
      // the access instructions ("key box A3") is a value too.
      const instructionCodes = getIn.match(/[\p{L}\d][\p{L}\d-]*\d[\p{L}\d-]*/gu) ?? [];
      const filledValues = [first!, to.name, addressOf(to), slots.door ?? "", ssid, slots.wifi, ...instructionCodes].filter((v) => v && v.trim().length > 0);
      const at = new Date();
      await this.conversations.post(c.conversation.id, { role, text: lines.join("\n\n"), audience: "everyone", ruleLine: true, filledValues, at, move: true, ...(asked ? { kind: "update" as const } : {}) }, actor, uow);
      // A colleague's own note is theirs: its own message, as written, a moment after the address (the
      // order of two lines never rests on one millisecond).
      if (input.note?.trim()) await this.conversations.post(c.conversation.id, { role, text: input.note.trim(), audience: "everyone", at: new Date(at.getTime() + 1) }, actor, uow);

      for (const t of await em.find(TicketSchema, { case: c.id, guestFacing: true, status: { $in: [...OPEN_TICKET_STATUSES] } })) {
        await this.tickets.release(t.id, `Guest moved to ${to.idReference}: nobody waits in the apartment now. Still needs fixing for the next arrival.`, actor, uow);
      }
      // The address is in the chat message above (and the apartment change paper): the line does not repeat it.
      // The apartment's name is a value: masked with the rest, never a word to translate ("Sunny Loft" stays).
      await this.cases.setGuestStatus(c.id, movedLine(to.name), actor, uow, { values: [to.name] });
      const updated = await this.cases.setStatus(c.id, "resolved", actor, uow);
      return { case: updated, option };
    });
  }
}
