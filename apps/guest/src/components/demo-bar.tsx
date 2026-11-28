import { useQuery } from "@tanstack/react-query";

import { sessionQuery } from "@/lib/session";

/** Guests of the data pack's situations, by reservation id: the demo's sign-in. */
const DEMO_GUESTS = [
  { id: "rsv-3eeb36b503f1", label: "S01 · Anna · Lindenhof Loft 31" },
  { id: "rsv-198d6c3f0eda", label: "S02 · Daniel · Studio 11, late arrival" },
  { id: "rsv-7d4f21c4d58c", label: "S05 · Carlos · Kanalblick 4.1, by car" },
  { id: "rsv-a461f8854adb", label: "S06 · Emma · Top 7, early check-in" },
] as const;

/**
 * Above the phone: whose app this is (guests never sign in; the app stands in for the booking
 * platforms' own) and that the platforms' colours imply no affiliation.
 */
export function DemoBar() {
  const { data } = useQuery(sessionQuery);
  const current = data?.reservationId ?? "";
  const known = DEMO_GUESTS.some((g) => g.id === current);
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
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </select>
      </label>
      <p>Demo. Not affiliated with Airbnb, Booking.com, Expedia or WhatsApp.</p>
    </div>
  );
}
