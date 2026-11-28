const DAY = 86_400_000;
const startOfDay = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const hhmm = (d: Date) => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/**
 * A moment as the console says it, also for the past: today the time only ("10:12"), the day
 * before or after "yesterday 10:12" / "tomorrow 10:12", within six days "Sun 08:29", further
 * "Sat 5 Dec".
 */
export function stamp(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  const days = Math.round((startOfDay(d.getTime()) - startOfDay(now)) / DAY);
  if (days === 0) return hhmm(d);
  if (days === 1) return `tomorrow ${hhmm(d)}`;
  if (days === -1) return `yesterday ${hhmm(d)}`;
  if (Math.abs(days) < 7) return `${d.toLocaleDateString("en-GB", { weekday: "short" })} ${hhmm(d)}`;
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
}

/** The same calendar day as now. */
export const isToday = (iso: string, now = Date.now()) => startOfDay(Date.parse(iso)) === startOfDay(now);
