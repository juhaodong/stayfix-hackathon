import { EntityManager } from "@mikro-orm/postgresql";
import { randomBytes } from "node:crypto";
import { Body, Controller, Get, ForbiddenException, ConflictException, NotFoundException, Optional, Param, Post, Req, UnprocessableEntityException } from "@nestjs/common";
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
/** The error code of a 409 from `POST /guest/new-stay` when every demo apartment is taken. */
export const DEMO_FULL = "demo_full";
const HANDOFF_TTL_MS = 10 * 60_000;
/** Different stays one caller may open per window: a page or a phone keeps its own, nobody walks the ids. */
const STAYS_PER_CALLER = 60;
const STAYS_WINDOW_MS = 10 * 60_000;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const handoffCode = () => Array.from(randomBytes(10), (b) => BASE32[b % 32]).join("");

@Controller("guest")
export class GuestController {
  private readonly made: { at: number; by: string }[] = [];
  /** `caller reservation` → when that caller last opened it. */
  private readonly opened = new Map<string, number>();
  /** Codes not yet used, in memory, at most two per conversation (the one on screen and the one before it): a restart only makes the guest scan a fresh one. */
  private readonly handoffs = new Map<string, { reservationId: string; conversationId: string; until: number }>();

  constructor(
    private readonly em: EntityManager,
    private readonly conversations: ConversationsService,
    private readonly workflow: CaseWorkflowService,
    private readonly newStays: NewStayService,
    @Optional() private readonly delivery?: GuestDelivery,
  ) {}

  @Post("session")
  @Access.guest("the guest app's entry: finds the stay's conversation and gives its guest-safe view")
  async session(@Body() body: unknown, @Req() req: Request): Promise<C.GuestSession> {
    const input = parse(C.StartGuestSession, body ?? {});
    this.countOpened(req.ip ?? "unknown", input.reservationId);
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

  private countOpened(by: string, reservationId: string): void {
    const now = Date.now();
    for (const [key, at] of this.opened) if (at <= now - STAYS_WINDOW_MS) this.opened.delete(key);
    const key = `${by} ${reservationId}`;
    if (!this.opened.has(key) && [...this.opened.keys()].filter((k) => k.startsWith(`${by} `)).length >= STAYS_PER_CALLER) {
      throw new UnprocessableEntityException("Too many stays opened just now: try again in a few minutes");
    }
    this.opened.set(key, now);
  }

  @Post("conversations/:id/handoff")
  @Access.guestOf("a one-time code for the guest's own stay, to open it on their phone")
  async handoff(@Param("id") conversationId: string): Promise<C.GuestHandoff> {
    const conv = await this.conversations.get(conversationId);
    if (!conv.reservationId) throw new NotFoundException("No stay found for this guest");
    const now = Date.now();
    // The code just replaced stays good: a phone that scanned it a moment before the screen moved on still gets in.
    const mine: string[] = [];
    for (const [code, h] of this.handoffs) {
      if (h.until <= now) this.handoffs.delete(code);
      else if (h.conversationId === conversationId) mine.push(code);
    }
    for (const code of mine.slice(0, -1)) this.handoffs.delete(code);
    const code = handoffCode();
    const until = now + HANDOFF_TTL_MS;
    this.handoffs.set(code, { reservationId: conv.reservationId, conversationId, until });
    return { code, expiresAt: new Date(until).toISOString() };
  }

  @Post("handoff/redeem")
  @Access.public("the phone's side of the QR code: a one-time code, used once within ten minutes, names the stay to open")
  redeem(@Body() body: unknown): { reservationId: string } {
    const { code } = parse(C.RedeemGuestHandoff, body ?? {});
    const h = this.handoffs.get(code);
    this.handoffs.delete(code);
    if (!h || h.until <= Date.now()) throw new NotFoundException("This code has expired. Scan the new one on the screen.");
    return { reservationId: h.reservationId };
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
    if (!made || "full" in made) this.made.splice(this.made.indexOf(slot), 1);
    if (!made) throw new UnprocessableEntityException("No new guest could be made just now: try again in a moment");
    if ("full" in made) throw new ConflictException({ code: DEMO_FULL, message: "All demo apartments are taken right now. Try a prepared situation below, or come back after the next reset." });
    return made;
  }

  @Get("situations")
  @Access.public("the demo's prepared situations: the pack's invented stays, to start the guest app with one")
  async situations(): Promise<C.GuestSituation[]> {
    const em = this.em.fork();
    const out: C.GuestSituation[] = [];
    for (const s of readSituations())
      for (const id of s.refs.reservationResourceIds ?? []) {
        const r = await em.findOne(ReservationSchema, id, { populate: ["unit"] });
        if (r) out.push({ id: s.id, title: s.title, about: s.whatIsGoingOn, reservationId: r.id, guest: r.guest.firstName, apartment: r.unit.name, city: r.unit.city });
      }
    return out;
  }
}
