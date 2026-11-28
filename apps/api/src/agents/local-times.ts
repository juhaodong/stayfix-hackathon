import { timeZoneOf } from "../domain/time.js";

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/;

const parts = (d: Date, tz: string) =>
  Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
const dayKey = (d: Date, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d);

/**
 * A time as a model can repeat it, in the apartment's zone: "19:08 today", "12:00 tomorrow
 * (Fri 27 Nov)", "18:40 yesterday", "Fri 27 Nov, 12:00". A model reads ISO strings in UTC, an hour
 * off in Berlin in winter.
 */
export function localTimeText(at: Date, tz: string, now = new Date()): string {
  const p = parts(at, tz);
  const clock = `${p.hour}:${p.minute}`;
  const date = `${p.weekday} ${p.day} ${p.month}`;
  const days = Math.round((Date.parse(dayKey(at, tz)) - Date.parse(dayKey(now, tz))) / 86_400_000);
  if (days === 0) return `${clock} today`;
  if (days === 1) return `${clock} tomorrow (${date})`;
  if (days === -1) return `${clock} yesterday (${date})`;
  return `${date}${p.year !== parts(now, tz).year ? ` ${p.year}` : ""}, ${clock}`;
}

/**
 * The same value with a `<field>Local` text beside every ISO time in it (`eta` → `etaLocal: "19:08
 * today"`), in the apartment's zone: an object with a `city` (or `place.city`) sets the zone for
 * itself and what it holds, else `city` given here, else Berlin. The ISO fields stay for code; the
 * prompts tell the models to say the local ones. `drop` removes fields a model must not repeat
 * (reservation codes). Pure; arrays and nested objects are walked.
 */
export function withLocalTimes<T>(value: T, opts: { city?: string | null; now?: Date; drop?: string[] } = {}): T {
  const now = opts.now ?? new Date();
  const drop = new Set(opts.drop ?? []);
  const walk = (v: unknown, tz: string): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x, tz));
    if (!v || typeof v !== "object" || v instanceof Date) return v;
    const o = v as Record<string, unknown>;
    const city = typeof o.city === "string" ? o.city : o.place && typeof (o.place as { city?: unknown }).city === "string" ? (o.place as { city: string }).city : null;
    const zone = city ? timeZoneOf(city) : tz;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      if (drop.has(k)) continue;
      out[k] = walk(x, zone);
      if (typeof x === "string" && ISO.test(x) && !(`${k}Local` in o)) out[`${k}Local`] = localTimeText(new Date(x), zone, now);
      else if (x instanceof Date && !(`${k}Local` in o)) out[`${k}Local`] = localTimeText(x, zone, now);
    }
    return out;
  };
  return walk(value, timeZoneOf(opts.city ?? "Berlin")) as T;
}

/**
 * Now, for a prompt, in plain words a model can repeat as they are: "Thursday 26 November,
 * 18:40". No zone name and no "local": a model copied "(it is 23:24 Thu local)" into a team note.
 */
export function nowText(city?: string | null, now = new Date()): string {
  const tz = timeZoneOf(city ?? "Berlin");
  const p = parts(now, tz);
  const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: tz }).format(now);
  const month = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: tz }).format(now);
  return `${weekday} ${p.day} ${month}, ${p.hour}:${p.minute}`;
}

/**
 * A context for a model with its clock said the plain way: the `localTime` label
 * ("Friday 01:02", which a model copied as "Local time Fri 01:02." into a team note) is replaced by
 * `now: "Friday 27 November, 01:02"` (nowText), in the apartment's zone. The rest is unchanged. The
 * type stays the caller's: only what the model reads changes.
 */
export function withPlainNow<T>(value: T, city?: string | null, now = new Date()): T {
  if (!value || typeof value !== "object" || !("localTime" in value)) return value;
  const { localTime: _label, ...rest } = value as T & { localTime: unknown };
  return { now: nowText(city, now), ...rest } as unknown as T;
}

/** The prompts' line about the clock: what now is, and that it is not news. */
export const NOW_RULE = "That is the time at the apartments; every …Local text in tool results is too. Say the …Local text beside each time, never the ISO field. Do not mention the current time unless someone asks for it.";
