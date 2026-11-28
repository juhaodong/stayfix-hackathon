import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type * as C from "@stayfix/contracts";
import { ConversationSchema, ReservationSchema, StaffSchema, UnitBlockSchema, UnitSchema } from "../entities/index.js";
import { currentSecret, logAccess, noteGivenToStay, setSecret } from "./access-codes.js";
import { ConversationsService } from "./conversations.service.js";
import { EventBus, makeEvent } from "./event-bus.js";
import { newId } from "./ids.js";
import { staysNow } from "./stays.js";
import { timeZoneOf } from "./time.js";

/** How long a shown code stays on the colleague's page (then it is masked again). */
export const SHOWN_FOR_MS = 30_000;

const SECRET_WORD: Record<C.AccessSecret, string> = { door: "door code", keybox: "keybox code", wifi: "Wi-Fi password" };

/**
 * An apartment's own commands: days it cannot be used, its steps of getting in, and its codes.
 * The only writer of `unit_block` and the access log's colleague rows. A code never leaves here except to
 * the colleague who asked (Show, logged) or to the guest in house (Change with "tell the guest", logged);
 * no event, log row or log line carries it.
 */
@Injectable()
export class ApartmentCommandsService {
  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
    private readonly conversations: ConversationsService,
  ) {}

  private async unitByCode(em: EntityManager, code: string, lock = false) {
    const u = await em.findOne(UnitSchema, code.startsWith("u_") ? { id: code } : { code: code.toUpperCase() }, lock ? { lockMode: LockMode.PESSIMISTIC_WRITE } : {});
    if (!u) throw new NotFoundException(`No apartment ${code}`);
    return u;
  }

  /** The staff row a log row names, when the colleague is known (an unknown header is logged by name only). */
  private async staffOf(em: EntityManager, actor: C.Actor): Promise<{ id: string | null; name: string }> {
    if (actor.type !== "staff") return { id: null, name: actor.type };
    const row = await em.findOne(StaffSchema, actor.staffId, { fields: ["id", "name"] });
    return { id: row?.id ?? null, name: row?.name ?? actor.name };
  }

  async block(code: string, input: C.CreateUnitBlock, actor: C.Actor): Promise<{ id: string }> {
    if (input.to < input.from) throw new BadRequestException("The last day comes before the first.");
    return this.bus.run(async ({ em, emit }) => {
      const u = await this.unitByCode(em, code, true);
      const id = newId("blk");
      em.create(UnitBlockSchema, { id, unit: u.id, fromDay: input.from, toDay: input.to, reason: input.reason, by: actor.type === "staff" ? actor.staffId : actor.type, createdAt: new Date(), removedAt: null });
      emit(makeEvent("unit.changed", actor, { unitId: u.id, change: "blocked", blockId: id }));
      return { id };
    });
  }

  /** Frees blocked days: only a block of this apartment (the one the route's access checked), else 404. */
  async unblock(code: string, blockId: string, actor: C.Actor): Promise<void> {
    await this.bus.run(async ({ em, emit }) => {
      const u = await this.unitByCode(em, code);
      const b = await em.findOne(UnitBlockSchema, { id: blockId, unit: u.id }, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!b || b.removedAt) throw new NotFoundException(`No block ${blockId}`);
      b.removedAt = new Date();
      emit(makeEvent("unit.changed", actor, { unitId: b.unit.id, change: "unblocked", blockId }));
    });
  }

  /** The steps of getting in, as written; the access log says who edited them. */
  async patchAccess(code: string, input: C.PatchApartmentAccess, actor: C.Actor): Promise<void> {
    await this.bus.run(async ({ em, emit }) => {
      const u = await this.unitByCode(em, code, true);
      u.access = { ...u.access, steps: input.steps };
      const who = await this.staffOf(em, actor);
      logAccess(em, { unitId: u.id, which: "steps", kind: "steps_edited", staffId: who.id, detail: `The steps of getting in were edited by ${who.name}.` });
      emit(makeEvent("unit.changed", actor, { unitId: u.id, change: "access_steps" }));
    });
  }

  /**
   * Changes a code: now, or at the next turnover (when the guest in house leaves; nobody in house: now).
   * With "tell the guest" (only now, and only with a guest in house) Fixie posts the new code in their chat.
   */
  async changeCode(code: string, input: C.ChangeAccessCode, actor: C.Actor, now = new Date()): Promise<{ from: string }> {
    // Telling the guest needs their chat: start it first (its own transaction) when they have none yet.
    if (input.tellGuest && input.from === "now") {
      const em = this.em.fork();
      const u = await this.unitByCode(em, code);
      const stay = (await em.find(ReservationSchema, { unit: u.id, status: { $nin: ["cancelled", "checked_out"] } })).find((r) => staysNow(r, now));
      if (stay) await this.conversations.findOrStart({ reservationId: stay.id, channel: "app_chat" }, { type: "agent", agentId: "concierge" });
    }
    return this.bus.run(async (uow) => {
      const { em, emit } = uow;
      const u = await this.unitByCode(em, code, true);
      const tz = timeZoneOf(u.city);
      const inHouse = (await em.find(ReservationSchema, { unit: u.id, status: { $nin: ["cancelled", "checked_out"] } })).find((r) => staysNow(r, now)) ?? null;
      const from = input.from === "next_turnover" && inHouse ? inHouse.checkOut : now;
      await setSecret(em, { unitId: u.id, which: input.which, secret: input.code, by: actor.type === "staff" ? actor.staffId : actor.type, from });
      const who = await this.staffOf(em, actor);
      const when = from.getTime() === now.getTime() ? "now" : `at the next turnover (${new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(from).replace(",", "")})`;
      logAccess(em, { unitId: u.id, which: input.which, kind: "changed", staffId: who.id, detail: `The ${SECRET_WORD[input.which]} was changed by ${who.name}, from ${when}.` });
      if (input.tellGuest && input.from === "now" && inHouse) {
        const conv = await em.findOne(ConversationSchema, { reservation: inHouse.id }, { orderBy: { createdAt: "desc" } });
        if (conv) {
          const first = inHouse.guest.name.split(" ")[0];
          const text = `${first}, the ${SECRET_WORD[input.which]} has changed. The new one is **${input.code}**.`;
          await this.conversations.post(conv.id, { role: "agent", text, audience: "everyone", ruleLine: true, filledValues: [first!, input.code] }, { type: "agent", agentId: "concierge" }, uow);
          await noteGivenToStay(em, { unitId: u.id, which: input.which, reservationId: inHouse.id, reservationCode: inHouse.code, how: "stay", at: now });
        }
      }
      emit(makeEvent("unit.changed", actor, { unitId: u.id, change: "access_code", which: input.which }));
      return { from: from.toISOString() };
    });
  }

  /** Shows a code to a colleague: logged first, then returned; shown on their page for 30 s. */
  async show(code: string, which: C.AccessSecret, actor: C.Actor, now = new Date()): Promise<C.ApartmentCodeReveal> {
    if (actor.type !== "staff") throw new ForbiddenException("Only a colleague can show a code.");
    const em = this.em.fork();
    const u = await this.unitByCode(em, code);
    const value = await currentSecret(em, u.id, which, now);
    if (value === null) throw new NotFoundException(`No ${SECRET_WORD[which]} is set for ${u.code}`);
    const who = await this.staffOf(em, actor);
    logAccess(em, { unitId: u.id, which, kind: "shown", staffId: who.id, detail: `The ${SECRET_WORD[which]} was shown to ${who.name}.`, at: now });
    await em.flush();
    return { which, value, shownAt: now.toISOString(), until: new Date(now.getTime() + SHOWN_FOR_MS).toISOString() };
  }
}
