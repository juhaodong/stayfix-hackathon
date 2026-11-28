/**
 * How papers write dates, times, money and places. Everything is local to the apartment's city:
 * a paper about Berlin says Berlin's time, whoever prints it.
 */

const part = (d: Date, tz: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...opts }).format(d);

/** "26 November 2026" */
export const dateLong = (iso: string, tz: string) => part(new Date(iso), tz, { day: "numeric", month: "long", year: "numeric" });

/** "26 November" */
export const dayMonth = (iso: string, tz: string) => part(new Date(iso), tz, { day: "numeric", month: "long" });

/** "26 Nov" */
export const dayMonthShort = (iso: string, tz: string) => part(new Date(iso), tz, { day: "numeric", month: "short" });

/** "26 Nov 2026" */
export const dateShort = (iso: string, tz: string) => part(new Date(iso), tz, { day: "numeric", month: "short", year: "numeric" });

/** "22:33" */
export const time = (iso: string, tz: string) => part(new Date(iso), tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** "26 November 2026, 22:33" */
export const dateTime = (iso: string, tz: string) => `${dateLong(iso, tz)}, ${time(iso, tz)}`;

/** "YYYY-MM-DD" in the zone, for comparing days. */
const dayKey = (iso: string, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(iso));

const hourOf = (iso: string, tz: string) => Number(part(new Date(iso), tz, { hour: "2-digit", hourCycle: "h23" }));

/**
 * A time said from the point of view of `now`: "00:31 tonight", "15:00 tomorrow", "09:00 on 3 December".
 * Tonight is the evening of today and the small hours after it.
 */
export function timeFrom(iso: string, now: string, tz: string): string {
  const t = time(iso, tz);
  const hours = (Date.parse(iso) - Date.parse(now)) / 3_600_000;
  const h = hourOf(iso, tz);
  if (hours >= 0 && hours < 12 && (h >= 18 || h < 6) && hourOf(now, tz) >= 12) return `${t} tonight`;
  if (dayKey(iso, tz) === dayKey(now, tz)) return `${t} today`;
  const tomorrow = new Date(Date.parse(now) + 86_400_000).toISOString();
  if (dayKey(iso, tz) === dayKey(tomorrow, tz)) return `${t} tomorrow`;
  return `${t} on ${dayMonth(iso, tz)}`;
}

/** "26 to 29 November 2026", "30 November to 2 December 2026" */
export function dateRange(from: string, to: string, tz: string): string {
  const [d1, m1, y1] = dateLong(from, tz).split(" ");
  const end = dateLong(to, tz);
  const [, m2, y2] = end.split(" ");
  if (y1 !== y2) return `${dateLong(from, tz)} to ${end}`;
  if (m1 !== m2) return `${d1} ${m1} to ${end}`;
  return `${d1} to ${end}`;
}

/** Whole nights between two check-in/out times. */
export const nights = (from: string, to: string) => Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000));

/** "€640.00" */
export const euro = (cents: number) => `€${(cents / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** "€300" for limits and whole amounts in sentences. */
export const euroWhole = (eur: number) => `€${eur.toLocaleString("en-GB")}`;

/** In a sentence: "€640", or "€640.50" when there are cents. */
export const euroInText = (cents: number) => (cents % 100 === 0 ? euroWhole(cents / 100) : euro(cents));

/** "Saturday" */
export const weekday = (iso: string, tz: string) => part(new Date(iso), tz, { weekday: "long" });

/** Calendar days from one date to another in the zone: 5 Nov 10:00 → 26 Nov 22:31 is 21. */
export const daysBetween = (from: string, to: string, tz: string) => Math.round((Date.parse(dayKey(to, tz)) - Date.parse(dayKey(from, tz))) / 86_400_000);

/** Same calendar day in the zone. */
export const sameDay = (a: string, b: string, tz: string) => dayKey(a, tz) === dayKey(b, tz);

/** "49 minutes", "2 hours 5 minutes", "3 days" */
export function duration(fromIso: string, toIso: string): string {
  const minutes = Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 60_000));
  if (minutes < 60) return plural(minutes, "minute");
  if (minutes < 48 * 60) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m ? `${plural(h, "hour")} ${plural(m, "minute")}` : plural(h, "hour");
  }
  return plural(Math.round(minutes / 1440), "day");
}

/** How long ago, roughly: "21 days", "3 weeks", "4 months". */
export function ago(fromIso: string, toIso: string): string {
  const days = Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000));
  if (days < 14) return plural(days, "day");
  if (days < 60) return plural(Math.round(days / 7), "week");
  return plural(Math.round(days / 30), "month");
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "1st", "2nd", "3rd", "4th" */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th"}`;
}

/** "No hot water" → "no hot water"; leaves "Wi-Fi", "SF-12" and "TV" alone (a capital after the first letter). */
export const lowerFirst = (s: string) => {
  const word = s.match(/^\S+/)?.[0] ?? "";
  return s && !/[A-Z]/.test(word.slice(1)) ? s[0]!.toLowerCase() + s.slice(1) : s;
};
export const upperFirst = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** Ends a phrase as a sentence. */
export const sentence = (s: string) => {
  const t = upperFirst(s.trim());
  return /[.!?]$/.test(t) ? t : `${t}.`;
};

export const firstName = (name: string) => name.split(" ")[0]!;

/** "Torstraße 101, 10115 Berlin" + "101" → "Torstraße 101, apartment 101, 10115 Berlin" */
export function withApartment(address: string, apartment: string): string {
  const i = address.indexOf(",");
  return i < 0 ? `${address}, apartment ${apartment}` : `${address.slice(0, i)}, apartment ${apartment}${address.slice(i)}`;
}

/** "Torstraße 101, 10115 Berlin" → "Torstraße 101" */
export const street = (address: string) => address.split(",")[0]!.trim();
