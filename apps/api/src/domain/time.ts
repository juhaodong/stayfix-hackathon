/** Apartment cities → IANA time zones. Extend when Arbio's data has more cities. */
const CITY_TZ: Record<string, string> = {
  Berlin: "Europe/Berlin",
  Munich: "Europe/Berlin",
  Vienna: "Europe/Vienna",
  // The other cities with apartments; `city.tz` holds the same.
  Cologne: "Europe/Berlin",
  Frankfurt: "Europe/Berlin",
  Hamburg: "Europe/Berlin",
  Leipzig: "Europe/Berlin",
  Salzburg: "Europe/Vienna",
};

export const timeZoneOf = (city: string) => CITY_TZ[city] ?? "Europe/Berlin";

const CLOCK = new Map<string, Intl.DateTimeFormat>();

/**
 * "14:30", "00:09": the one clock time every sentence the api writes uses: the apartment's
 * zone, 24 h, two-digit hours and minutes. Board sentences, fix steps, the guest's status line,
 * papers' captions, the jobs' lines in the room, the …Local text for the models.
 */
export function clockTime(d: Date, timeZone: string): string {
  let f = CLOCK.get(timeZone);
  if (!f) CLOCK.set(timeZone, (f = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone })));
  return f.format(d);
}

/** "Thursday 22:10" in the apartment's zone: the time now in plain words a model may repeat. */
export function localTimeLabel(now: Date, timeZone: string): string {
  return `${new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone }).format(now)} ${clockTime(now, timeZone)}`;
}

