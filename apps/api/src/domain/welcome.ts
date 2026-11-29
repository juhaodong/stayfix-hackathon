import type { Actor } from "@stayfix/contracts";
import type { Reservation } from "../entities/index.js";
import type { ConversationsService } from "./conversations.service.js";
import { guestUnitOf } from "./places.js";
import { dayLabel } from "./day-label.js";

const AUTOMATION: Actor = { type: "system" };
const SENDER = { id: "automation", name: "StayFix (automatic message)" };
const channelOf = (channelName: string) => (channelName === "airbnbOfficial" ? "airbnb" : channelName);

/**
 * What our automation sends a booking: the confirmation, and on the day of arrival the check-in
 * message (the steps from the apartment's guide; the code only on the reservation page). Marked as
 * automation on the booking's channel. `r` comes with its unit and the unit's layers.
 */
export async function postWelcome(conversations: ConversationsService, conversationId: string, r: Reservation, checkInSentAt: Date): Promise<void> {
  const unit = guestUnitOf(r.unit, { wifi: null, door: null });
  const first = r.guest.firstName;
  const automation = { channel: channelOf(r.channelName) };
  const steps = (unit.checkInSteps ?? []).map((s, i) => `${i + 1}. ${s.title}: ${s.text}`).join("\n");
  const say = (text: string, at: Date) => conversations.post(conversationId, { role: "agent", text, audience: "everyone", author: SENDER, automation, at }, AUTOMATION);
  await say(`Hi ${first}, thank you for booking ${unit.name} from ${dayLabel(r.arrivalDate)} to ${dayLabel(r.departureDate)}. Your check-in details follow on the day you arrive.`, r.reservationCreatedAt);
  await say(
    [
      `Hi ${first}, your stay at ${unit.name} starts today. Check-in from ${r.checkInTime}, check-out until ${r.checkOutTime}.`,
      `Address: ${unit.address}${unit.locationInBuilding ? `. ${unit.locationInBuilding}` : ""}.`,
      steps,
      "Your personal code opens every door: it is on your reservation page under “See how to get in”.",
      "If you need anything, just reply to this message.",
    ].join("\n"),
    checkInSentAt,
  );
}
