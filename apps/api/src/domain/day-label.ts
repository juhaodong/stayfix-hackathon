/** A local date (YYYY-MM-DD) as "Tue 1 Dec". */
export const dayLabel = (ymd: string): string =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
