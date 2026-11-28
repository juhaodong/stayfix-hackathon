/**
 * The demo video's starting point (demo/SCRIPT.md, shots 3–5): Anna arrives at Lindenhof Loft 31
 * today. Her thread holds only the booking confirmation and the check-in message; the boiler's F.28
 * is not reported yet, so there is no case, no job and no technician. Run after the base seed and
 * `seedDemo({ story: true })`.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { ConversationSchema, MessageSchema, ReservationSchema } from "../entities/index.js";
import { localInstant } from "../domain/stays.js";
import { DEMO } from "./demo.js";

const ZONE = "Europe/Berlin";
const USUAL_CHECK_IN = "15:00";

const localDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(d);
const localHour = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", hourCycle: "h23" }).format(d));

export async function seedStory(orm: MikroORM, now = new Date()) {
  const em = orm.em.fork();
  const r = await em.findOneOrFail(ReservationSchema, DEMO.anna.reservationId);
  const today = localDate(now);
  const wasArrival = r.arrivalDate;
  // Check-in has begun when the camera rolls: the usual 15:00, or the hour that has just started.
  const hour = Math.min(Number(USUAL_CHECK_IN.slice(0, 2)), localHour(now));
  r.arrivalDate = today;
  r.checkInTime = `${String(hour).padStart(2, "0")}:00`;
  r.checkInAt = localInstant(today, r.checkInTime, ZONE);
  r.lifecycleState = "during_stay";

  const conversation = await em.findOneOrFail(ConversationSchema, { reservation: r.id }, { orderBy: { createdAt: "desc" } });
  const messages = await em.find(MessageSchema, { conversation: conversation.id }, { orderBy: { createdAt: "asc" } });
  for (const m of messages) {
    if (!m.isAutomation || m.sentBy !== "Arbio (automatic message)") em.remove(m);
    else m.text = m.text.replaceAll(wasArrival, today);
  }
  conversation.mode = "agent";
  await em.flush();
}
