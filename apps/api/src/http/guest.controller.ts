import { EntityManager } from "@mikro-orm/postgresql";
import { Body, Controller, Get, ForbiddenException, NotFoundException, Optional, Post, Req, UnprocessableEntityException } from "@nestjs/common";
import type { Request } from "express";
import * as C from "@stayfix/contracts";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { ReservationSchema } from "../entities/index.js";
import { guestBooking } from "../domain/guest-booking.js";
import { signGuestToken } from "../domain/guest-token.js";
import { NewStayService } from "../domain/new-stay.js";
import { env } from "../env.js";
import { readSituations } from "../seed/pack.js";
import { GuestDelivery } from "../translate/guest-delivery.js";
import { parse } from "./zod.js";
import { Access } from "./access.js";

/**
 * Entry for the guest app. No guest login at the hackathon: the demo picks a stay by its
 * reservation id and gets a signed token for that stay's conversation.
 */
/** New stays one caller may create per window, and all callers together. */
const NEW_STAYS_PER_CALLER = 5;
const NEW_STAYS_IN_ALL = 60;
const NEW_STAY_WINDOW_MS = 10 * 60_000;

@Controller("guest")
export class GuestController {
  private readonly made: { at: number; by: string }[] = [];

  constructor(
    private readonly em: EntityManager,
    private readonly conversations: ConversationsService,
    private readonly workflow: CaseWorkflowService,
    private readonly newStays: NewStayService,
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

  @Post("new-stay")
  @Access.public("the demo's \"new guest\": only with DEMO_RESET on, a few per caller and in all per ten minutes; a reset wipes what it made")
  async newStay(@Body() body: unknown, @Req() req: Request): Promise<{ reservationId: string }> {
    if (!env.demoReset) throw new ForbiddenException("New guests are a demo feature: it is off here");
    const input = parse(C.NewGuestStay, body ?? {});
    const now = Date.now();
    while (this.made.length && now - this.made[0]!.at > NEW_STAY_WINDOW_MS) this.made.shift();
    const by = req.ip ?? "unknown";
    if (this.made.length >= NEW_STAYS_IN_ALL || this.made.filter((m) => m.by === by).length >= NEW_STAYS_PER_CALLER) throw new UnprocessableEntityException("Too many new guests just now: try again in a few minutes");
    // Counted before the work starts, so requests at the same moment cannot all pass; given back if it fails.
    const slot = { at: now, by };
    this.made.push(slot);
    const made = await this.newStays.create(input).catch(() => null);
    if (!made) {
      this.made.splice(this.made.indexOf(slot), 1);
      throw new UnprocessableEntityException("No new guest could be made just now: try again in a moment");
    }
    return made;
  }

  @Get("situations")
  @Access.public("the demo's prepared situations: the pack's invented stays, to start the guest app with one")
  async situations(): Promise<C.GuestSituation[]> {
    const em = this.em.fork();
    const out: C.GuestSituation[] = [];
    for (const s of readSituations()) {
      const id = s.refs.reservationResourceIds?.[0];
      const r = id ? await em.findOne(ReservationSchema, id, { populate: ["unit"] }) : null;
      if (!r) continue;
      out.push({ id: s.id, title: s.title, about: s.whatIsGoingOn, reservationId: r.id, guest: r.guest.firstName, apartment: r.unit.name, city: r.unit.city });
    }
    return out;
  }
}
