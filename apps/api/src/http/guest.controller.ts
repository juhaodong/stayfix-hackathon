import { EntityManager } from "@mikro-orm/postgresql";
import { Body, Controller, NotFoundException, Optional, Post } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { ReservationSchema } from "../entities/index.js";
import { guestBooking } from "../domain/guest-booking.js";
import { signGuestToken } from "../domain/guest-token.js";
import { GuestDelivery } from "../translate/guest-delivery.js";
import { parse } from "./zod.js";
import { Access } from "./access.js";

/**
 * Entry for the guest app. No guest login at the hackathon: the demo picks a stay by its
 * reservation id and gets a signed token for that stay's conversation.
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
    const r = await em.findOne(ReservationSchema, input.reservationId);
    if (!r) throw new NotFoundException("No stay found for this guest");
    const conv = await this.conversations.findOrStart({ reservationId: r.id, channel: "app_chat" });
    const scope = { conversationId: conv.id, reservationId: r.id };
    // The conversation's language: the guest's own, else their profile's; the status line in it.
    const language = await this.conversations.languageOf(conv.id);
    const stay = await this.workflow.guestContext(scope);
    // The status line in the guest's language when it was translated (never a model here).
    const activeCase = stay.activeCase && this.delivery ? await this.delivery.caseView(stay.activeCase, language) : stay.activeCase;
    const booking = await guestBooking(em, r, new Date());
    const claims = { conversationId: conv.id, reservationId: r.id };
    const session = signGuestToken(claims, "session");
    const url = signGuestToken(claims, "url");
    return { conversationId: conv.id, reservationId: r.id, stay: { ...stay, activeCase }, language, booking, token: session.token, tokenExpiresAt: session.expiresAt, urlToken: url.token };
  }
}
