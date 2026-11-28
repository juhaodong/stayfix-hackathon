/** Apartment cities (the pack's names) → IANA time zones; `city.tz` holds the same. */
const CITY_TZ: Record<string, string> = { Berlin: "Europe/Berlin", Wien: "Europe/Vienna", Vienna: "Europe/Vienna" };

export const timeZoneOf = (city: string) => CITY_TZ[city] ?? "Europe/Berlin";
/** The zone of a city the code knows by name, else undefined. */
export const knownTimeZoneOf = (city: string): string | undefined => CITY_TZ[city];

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

