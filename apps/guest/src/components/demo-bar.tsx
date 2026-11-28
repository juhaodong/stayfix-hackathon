import { useQuery } from "@tanstack/react-query";

import { sessionQuery } from "@/lib/session";

/** Guests of the data pack's situations, by reservation id: the demo's sign-in. */
const DEMO_GUESTS = [
  { id: "rsv-3eeb36b503f1", label: "S01 · Anna · Lindenhof Loft 31" },
  { id: "rsv-198d6c3f0eda", label: "S02 · Daniel · Studio 11, late arrival" },
  { id: "rsv-7d4f21c4d58c", label: "S05 · Carlos · Kanalblick 4.1, by car" },
  { id: "rsv-a461f8854adb", label: "S06 · Emma · Top 7, early check-in" },
] as const;

/** Above the phone, one slim line: whose app this is (guests never sign in; the app stands in for the booking platforms' own). */
export function DemoBar() {
  const { data } = useQuery(sessionQuery);
  const current = data?.reservationId ?? "";
  const known = DEMO_GUESTS.some((g) => g.id === current);
  return (
    <div className="flex w-full max-w-[420px] px-4 py-1 text-xs text-muted-foreground sm:px-0">
      <label className="flex min-w-0 flex-1 items-center gap-2">
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] tracking-wider uppercase">Demo</span>
        <select
          className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs text-foreground"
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
    </div>
  );
}
