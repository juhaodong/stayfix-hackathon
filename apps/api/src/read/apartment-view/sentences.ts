import { CHANNEL_LABEL } from "@stayfix/contracts";
/**
 * Every sentence the apartment page and list say, as templates from facts, in the apartment's
 * time zone. The same facts always read the same; no model writes any of them.
 */

const fmt = (d: Date, tz: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...o }).format(d).replace(",", "");

/** "2026-11-27" in the apartment's zone. */
export const localDay = (d: Date, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d);
/** "14:20". */
export const clock = (d: Date, tz: string) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
/** "27 Nov". */
export const dayMonth = (d: Date, tz: string) => fmt(d, tz, { day: "numeric", month: "short" });
/** "Fri 27 Nov". */
export const weekdayDayMonth = (d: Date, tz: string) => fmt(d, tz, { weekday: "short", day: "numeric", month: "short" });
/** "Sun 29". */
export const weekdayDay = (d: Date, tz: string) => fmt(d, tz, { weekday: "short", day: "numeric" });
/** "Fri 27 Nov, 14:20". */
export const at = (d: Date, tz: string) => `${weekdayDayMonth(d, tz)}, ${clock(d, tz)}`;
/** A stay's times on the calendar: "in Sat 15:00 → out Wed 11:00". */
export const stayWhen = (checkIn: Date, checkOut: Date, tz: string) => `in ${fmt(checkIn, tz, { weekday: "short" })} ${clock(checkIn, tz)} → out ${fmt(checkOut, tz, { weekday: "short" })} ${clock(checkOut, tz)}`;
/** A local date (YYYY-MM-DD) as "Sun 29 Nov". */
export const dayLabel = (ymd: string) => fmt(new Date(`${ymd}T12:00:00Z`), "UTC", { weekday: "short", day: "numeric", month: "short" });

export const euro = (cents: number) => `€${(cents / 100).toLocaleString("en-GB", { maximumFractionDigits: 0 })}`;

export const channelWord = (c: string) => (CHANNEL_LABEL as Record<string, string>)[c] ?? c;

const LANGUAGE: Record<string, string> = { en: "English", de: "German", fr: "French", es: "Spanish", it: "Italian", nl: "Dutch", pl: "Polish" };
export const languageWord = (l: string) => LANGUAGE[l] ?? l;

/** "25 Nov to Sun 29 Nov, checks out 11:00 · Booking.com · business". */
export function stayingLine(r: { checkIn: Date; checkOut: Date; channel: string; purpose: string }, tz: string): string {
  return `${dayMonth(r.checkIn, tz)} to ${weekdayDayMonth(r.checkOut, tz)}, checks out ${clock(r.checkOut, tz)} · ${channelWord(r.channel)} · ${r.purpose}`;
}

/** "Tue 1 Dec 15:00 to Fri 4 Dec · Direct · speaks Italian". */
export function nextLine(r: { checkIn: Date; checkOut: Date; channel: string; guest: { language: string } }, tz: string): string {
  return `${weekdayDayMonth(r.checkIn, tz)} ${clock(r.checkIn, tz)} to ${weekdayDayMonth(r.checkOut, tz)} · ${channelWord(r.channel)} · speaks ${languageWord(r.guest.language)}`;
}

/** The free nights between two stays: "Free tonight after James leaves: Sun 29 and Mon 30 Nov." (none: null). */
export function freeLine(leaving: { first: string; checkOut: Date } | null, nextIn: Date | null, now: Date, tz: string): string | null {
  const from = leaving ? leaving.checkOut : now;
  const until = nextIn;
  if (!until) return leaving ? `Free after ${leaving.first} leaves, nothing booked yet.` : null;
  const nights: string[] = [];
  for (let d = localDay(from, tz); d < localDay(until, tz); d = addDay(d)) nights.push(d);
  if (!nights.length) return null;
  const words = nights.map((d, i) => {
    const date = new Date(`${d}T12:00:00Z`);
    const sameMonth = i < nights.length - 1 && d.slice(5, 7) === nights[nights.length - 1]!.slice(5, 7);
    return fmt(date, "UTC", sameMonth ? { weekday: "short", day: "numeric" } : { weekday: "short", day: "numeric", month: "short" });
  });
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
  return leaving ? `Free tonight after ${leaving.first} leaves: ${list}.` : `Free: ${list}.`;
}

export const addDay = (ymd: string, n = 1) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** "1st", "2nd", "3rd", "4th". */
export const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

export const LOCK_WORD: Record<string, string> = { keypad: "Keypad", keybox: "Keybox", smart_lock: "Smart lock", reception: "Reception" };
export const APPLIANCE_WORD: Record<string, string> = {
  boiler: "Boiler",
  heating: "Heating",
  ac: "Air conditioning",
  oven: "Oven",
  washing_machine: "Washing machine",
  dishwasher: "Dishwasher",
  router: "Wi-Fi router",
  smart_lock: "Door lock",
  tv: "TV",
  water_main: "Water stop valve",
};
export const SECRET_LABEL: Record<"door" | "keybox" | "wifi", string> = { door: "Door code", keybox: "Keybox code", wifi: "Wi-Fi password" };

/** "Who gets the code": the rule, said once. */
export const WHO_GETS_THE_CODE = "The guest of the stay, from Fixie in their chat on arrival day at 08:00. Never from a file, never earlier.";
