import { useQuery } from "@tanstack/react-query";

import { sessionQuery } from "@/lib/session";

/** Guests of the data pack's situations, by booking number: the demo's sign-in. */
const DEMO_GUESTS = [
  { code: "96350295", label: "S01 · Anna · Loft 31, no heating" },
  { code: "95646553", label: "S02 · Daniel · Studio 11, late arrival" },
  { code: "98572413", label: "S05 · Carlos · Kanalblick 4.1, by car" },
  { code: "97191014", label: "S06 · Emma · Top 7, early check-in" },
] as const;

/**
 * Above the phone: whose app this is (guests never sign in; the app stands in for the booking
 * platforms' own) and that the platforms' colours imply no affiliation.
 */
export function DemoBar() {
  const { data } = useQuery(sessionQuery);
  const current = data?.stay.reservation.code ?? "";
  const known = DEMO_GUESTS.some((g) => g.code === current);
  return (
    <div className="flex w-full max-w-[420px] flex-col gap-1 px-4 py-2 text-xs text-muted-foreground sm:px-0">
      <label className="flex items-center gap-2">
        <span className="shrink-0 font-medium text-foreground">Demo guest</span>
        <select
          className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-background px-2 text-sm text-foreground"
          value={current}
          onChange={(e) => window.location.assign(`/?r=${encodeURIComponent(e.target.value)}`)}
        >
          {!known && <option value={current}>{data ? `${data.stay.reservation.guestName} · ${data.stay.unit.name}` : "…"}</option>}
          {DEMO_GUESTS.map((g) => (
            <option key={g.code} value={g.code}>
              {g.label}
            </option>
          ))}
        </select>
      </label>
      <p>Demo. Not affiliated with Airbnb, Booking.com, Expedia or WhatsApp.</p>
    </div>
  );
}
