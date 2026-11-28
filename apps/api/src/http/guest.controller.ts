import { EntityManager } from "@mikro-orm/postgresql";
import { Body, Controller, NotFoundException, Optional, Post } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { staysNow, OFF_STATES } from "../domain/stays.js";
import { EventSchema, ReservationSchema, UnitSchema } from "../entities/index.js";
import { guestBooking } from "../domain/guest-booking.js";
import { GuestDelivery } from "../translate/guest-delivery.js";
import { parse } from "./zod.js";
import { Access } from "./access.js";

/**
 * Entry for the guest app. No guest login at the hackathon: the demo picks a stay by unit code
 * (the guest currently in house) or by reservation code.
 */
@Controller("guest")
export class GuestController {
  constructor(
    private readonly em: EntityManager,
    private readonly conversations: ConversationsService,
    private readonly workflow: CaseWorkflowService,
    @Optional() private readonly delivery?: GuestDelivery,
  ) {}

  @Post("session")
  @Access.guest("the guest app's entry: finds the stay's conversation and gives its guest-safe view")
  async session(@Body() body: unknown): Promise<C.GuestSession> {
    const input = parse(C.StartGuestSession, body ?? {});
    const em = this.em.fork();
    const r = input.reservationCode && !input.unitCode ? await em.findOne(ReservationSchema, { externalId: input.reservationCode }) : await this.stayIn(em, input.unitCode ?? "BER-MIT-101", input.reservationCode);
    if (!r) throw new NotFoundException("No stay found for this guest");
    const conv = await this.conversations.findOrStart({ reservationId: r.id, channel: "app_chat" });
    const scope = { conversationId: conv.id, reservationId: r.id };
    // The conversation's language: the guest's own, else their profile's; the status line in it.
    const language = await this.conversations.languageOf(conv.id);
    const stay = await this.workflow.guestContext(scope);
    // The status line in the guest's language when it was translated (never a model here).
    const activeCase = stay.activeCase && this.delivery ? await this.delivery.caseView(stay.activeCase, language) : stay.activeCase;
    const booking = await guestBooking(em, r, new Date());
    return { conversationId: conv.id, reservationId: r.id, stay: { ...stay, activeCase }, language, booking };
  }

  /**
   * One guest per apartment link. The stay this tab found for this link before
   * (`remembered`) comes first, while it is in house and lives in this apartment now or was moved
   * out of it: a moved guest's tab never turns into the next guest of the old apartment, and
   * two stays in house at once each keep their own tab. Otherwise the guest in house there now (the
   * latest arrival, should two overlap); nobody in house is nobody.
   */
  private async stayIn(em: EntityManager, unitCode: string, remembered?: string) {
    const unit = await em.findOne(UnitSchema, { idReference: unitCode }, { fields: ["id"] });
    if (!unit) return null;
    if (remembered) {
      // Staying is a matter of time: nothing sets "in_house" at check-in.
      const found = await em.findOne(ReservationSchema, { externalId: remembered });
      const r = found && staysNow(found, new Date()) ? found : null;
      if (r && r.unit.id === unit.id) return r;
      if (r) {
        const moves = await em.find(EventSchema, { type: "reservation.relocated", payload: { reservationId: r.id } });
        if (moves.some((e) => e.payload.type === "reservation.relocated" && e.payload.fromUnitId === unit.id)) return r;
      }
    }
    const now = new Date();
    return (await em.find(ReservationSchema, { unit: unit.id, lifecycleState: { $nin: OFF_STATES }, checkInAt: { $lte: now }, checkOutAt: { $gt: now } }, { orderBy: { checkInAt: "desc" } })).find((x) => staysNow(x, now)) ?? null;
  }
}
