/**
 * The demo video's starting point (demo/SCRIPT.md, shots 3–5): Anna arrives at Lindenhof Loft 31
 * today. Her thread holds only what our automation sends a booking (the confirmation and the
 * check-in message); the boiler's F.28 is not reported yet, so there is no case, no job and no
 * technician. Run after the base seed and `seedDemo({ story: true })`.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import type { ConversationsService } from "../domain/conversations.service.js";
import { guestUnitOf, UNIT_PLACE } from "../domain/places.js";
import { localInstant } from "../domain/stays.js";
import { AttachmentSchema, ConversationSchema, MessageSchema, ReservationSchema, TicketSchema } from "../entities/index.js";
import { DEMO } from "./demo.js";
import { dayLabel } from "../domain/day-label.js";

const ZONE = "Europe/Berlin";
const USUAL_CHECK_IN = "15:00";
const DAY_MS = 86_400_000;
const AUTOMATION: Actor = { type: "system" };
const SENDER = { id: "automation", name: "StayFix (automatic message)" };

const localDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(d);
const localHour = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", hourCycle: "h23" }).format(d));
const daysBetween = (from: string, to: string) => Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS));
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const channelOf = (channelName: string) => (channelName === "airbnbOfficial" ? "airbnb" : channelName);

export async function seedStory(orm: MikroORM, conversations: ConversationsService, now = new Date()) {
  const em = orm.em.fork();
  const r = await em.findOneOrFail(ReservationSchema, DEMO.anna.reservationId, { populate: UNIT_PLACE });
  const today = localDate(now);
  const nights = daysBetween(r.arrivalDate, r.departureDate);
  // Check-in has begun when the camera rolls: the usual 15:00, or the hour that has just started.
  const hour = Math.min(Number(USUAL_CHECK_IN.slice(0, 2)), localHour(now));
  r.arrivalDate = today;
  // The pack's departure (and its cleaning) stays while it is still to come; a reset on a later day keeps the stay's length.
  if (r.departureDate <= today) r.departureDate = addDays(today, nights);
  r.checkInTime = `${String(hour).padStart(2, "0")}:00`;
  r.checkInAt = localInstant(today, r.checkInTime, ZONE);
  r.checkOutAt = localInstant(r.departureDate, r.checkOutTime, ZONE);
  r.lifecycleState = "during_stay";

  await em.flush();
  const conversation = await em.findOneOrFail(ConversationSchema, (await conversations.findOrStart({ reservationId: r.id, channel: "app_chat" })).id);
  const thread = await em.find(MessageSchema, { conversation: conversation.id }, { fields: ["id"] });
  await em.nativeDelete(AttachmentSchema, { ownerKind: "message", ownerId: { $in: thread.map((m) => m.id) } });
  for (const m of thread) em.remove(m);
  conversation.mode = "agent";
  await em.flush();
  // The plan's past repairs on this apartment (an earlier guest's F.28): in the story the fault is news today.
  const pastRepairs = await em.find(TicketSchema, { reservation: { unit: r.unit.id }, department: "maintenance", jobId: { $ne: null }, case: null }, { fields: ["id"] });
  if (pastRepairs.length) await em.nativeDelete(TicketSchema, { id: { $in: pastRepairs.map((t) => t.id) } });

  const unit = guestUnitOf(r.unit, { wifi: null, door: null });
  const first = r.guest.firstName;
  const automation = { channel: channelOf(r.channelName) };
  const confirmation = `Hi ${first}, thank you for booking ${unit.name} from ${dayLabel(r.arrivalDate)} to ${dayLabel(r.departureDate)}. Your check-in details follow on the day you arrive.`;
  const steps = (unit.checkInSteps ?? []).map((s, i) => `${i + 1}. ${s.title}: ${s.text}`).join("\n");
  const checkIn = [
    `Hi ${first}, your stay at ${unit.name} starts today. Check-in from ${r.checkInTime}, check-out until ${r.checkOutTime}.`,
    `Address: ${unit.address}${unit.locationInBuilding ? `. ${unit.locationInBuilding}` : ""}.`,
    steps,
    "Your personal code opens every door: it is on your reservation page under “See how to get in”.",
    "If you need anything, just reply to this message.",
  ].join("\n");
  const say = (text: string, at: Date) => conversations.post(conversation.id, { role: "agent", text, audience: "everyone", author: SENDER, automation, at }, AUTOMATION);
  await say(confirmation, r.reservationCreatedAt);
  await say(checkIn, new Date(Math.min(now.getTime() - 60 * 60_000, r.checkInAt.getTime() - 3 * 60 * 60_000)));
}
