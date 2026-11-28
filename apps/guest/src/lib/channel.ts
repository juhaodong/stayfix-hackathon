import type { ChannelName, GuestMessage } from "@stayfix/contracts";

/**
 * The booking platform a guest talks through, as the guest app shows it: the platform's name and
 * an accent close to its brand colour (white text on it stays readable). No logos.
 */
export type Channel = { name: string; accent: string | null };

const BY_KEY: Record<string, Channel> = {
  airbnb: { name: "Airbnb", accent: "#E31C5F" },
  airbnbOfficial: { name: "Airbnb", accent: "#E31C5F" },
  bookingcom: { name: "Booking.com", accent: "#003580" },
  expedia: { name: "Expedia", accent: "#1E2A5A" },
  homeaway: { name: "Vrbo", accent: "#1C4695" },
  whatsapp: { name: "WhatsApp", accent: "#128C7E" },
  email: { name: "Email", accent: null },
  direct: { name: "Direct booking", accent: null },
};

export const channelOf = (key: string | null | undefined): Channel => (key && BY_KEY[key]) || { name: "StayFix", accent: null };

/** The thread's channel: the latest message that names one, else where the stay was booked. */
export function threadChannel(messages: Pick<GuestMessage, "communicationType" | "createdAt">[], booked: ChannelName | undefined): Channel {
  const latest = messages.filter((m) => m.communicationType).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return channelOf(latest?.communicationType ?? booked);
}
