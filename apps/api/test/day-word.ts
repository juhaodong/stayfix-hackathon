/**
 * How the case's sentences name the day of `at`, seen from now in the apartment's time zone: "today"
 * or "tomorrow". Tests that set a time "45 minutes from now" use it, so they pass at any hour (late in
 * the evening that time is tomorrow).
 */
export function dayWord(at: Date, timeZone = "Europe/Berlin", now = new Date()): "today" | "tomorrow" {
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(d);
  return day(at) === day(now) ? "today" : "tomorrow";
}

const clockOf = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(d);

/**
 * A time as the short sentences write it, seen from now: "00:39" the same day, "tomorrow 00:39" the
 * next (the step's "done by …", the card's line).
 */
export function shortWhen(at: Date, timeZone = "Europe/Berlin", now = new Date()): string {
  return dayWord(at, timeZone, now) === "tomorrow" ? `tomorrow ${clockOf(at, timeZone)}` : clockOf(at, timeZone);
}
