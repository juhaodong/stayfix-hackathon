/**
 * How the group panel says a day and an amount. Days are the console's local days (the
 * apartment's city in the demo); within a week a weekday ("Monday"), else the date ("1 December").
 */
const DAY = 86_400_000;
const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export const weekday = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "long" });
export const dateWord = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
export const fullDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

/** "Monday" within the coming week, "tomorrow", "today", else "1 December". */
export function dayWord(iso: string, now: Date): string {
  const days = Math.round((dayStart(new Date(iso)) - dayStart(now)) / DAY);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days > 1 && days < 7) return weekday(iso);
  return dateWord(iso);
}

/** "€480.00" */
export const euros = (eur: number) => `€${eur.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** "€25" for a whole amount, "€18.50" otherwise. */
export const eurosShort = (eur: number) => (Number.isInteger(eur) ? `€${eur}` : euros(eur));
