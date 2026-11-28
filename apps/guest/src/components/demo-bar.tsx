import type { ChannelName } from "@stayfix/contracts";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { api, ApiError } from "@/lib/api";
import { channelOf } from "@/lib/channel";
import { sessionQuery } from "@/lib/session";

/** Guests of the data pack's situations, by reservation id: the demo's sign-in. */
const DEMO_GUESTS = [
  { id: "rsv-3eeb36b503f1", label: "S01 · Anna · Lindenhof Loft 31" },
  { id: "rsv-198d6c3f0eda", label: "S02 · Daniel · Studio 11, late arrival" },
  { id: "rsv-7d4f21c4d58c", label: "S05 · Carlos · Kanalblick 4.1, by car" },
  { id: "rsv-a461f8854adb", label: "S06 · Emma · Top 7, early check-in" },
] as const;
const NEW = "new";
const CHANNELS: ChannelName[] = ["airbnbOfficial", "bookingcom", "expedia", "direct"];

/** Whether the api runs the demo (new guests and resets on). */
const demoQuery = queryOptions({
  queryKey: ["demo-on"],
  queryFn: async () => (await api<{ demo?: boolean }>("/health")).demo === true,
  staleTime: 5 * 60_000,
  retry: false,
});

const open = (reservationId: string) => window.location.assign(`/?r=${encodeURIComponent(reservationId)}`);

/**
 * Above the phone: whose app this is (guests never sign in; the app stands in for the booking
 * platforms' own), a new guest of one's own while the demo is on, and that the platforms' colours
 * imply no affiliation.
 */
export function DemoBar() {
  const { data } = useQuery(sessionQuery);
  const { data: demo } = useQuery(demoQuery);
  const [making, setMaking] = useState(false);
  const current = data?.reservationId ?? "";
  const known = DEMO_GUESTS.some((g) => g.id === current);
  return (
    <div className="flex w-full max-w-[420px] flex-col gap-1 px-4 py-2 text-xs text-muted-foreground sm:px-0">
      <label className="flex items-center gap-2">
        <span className="shrink-0 font-medium text-foreground">Demo guest</span>
        <select
          className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-background px-2 text-sm text-foreground"
          value={making ? NEW : current}
          onChange={(e) => (e.target.value === NEW ? setMaking(true) : open(e.target.value))}
        >
          {!known && <option value={current}>{data ? `${data.stay.reservation.guestName} · ${data.stay.unit.name}` : "…"}</option>}
          {DEMO_GUESTS.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
          {demo && <option value={NEW}>New guest, arriving today…</option>}
        </select>
      </label>
      {making && <NewGuest onCancel={() => setMaking(false)} />}
      <p>Demo. Not affiliated with Airbnb, Booking.com, Expedia or WhatsApp.</p>
    </div>
  );
}

function NewGuest({ onCancel }: { onCancel: () => void }) {
  const [name, setName] = useState("");
  const [channel, setChannel] = useState<ChannelName | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const made = await api<{ reservationId: string }>("/guest/new-stay", { method: "POST", body: JSON.stringify({ ...(name.trim() ? { name: name.trim() } : {}), ...(channel ? { channel } : {}) }) });
      open(made.reservationId);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 422 ? (/"message":"([^"]+)"/.exec(e.message)?.[1] ?? "Not possible right now.") : "The new guest was not created. Try again.");
      setBusy(false);
    }
  };
  return (
    <form
      className="mt-1 flex flex-col gap-2 rounded-lg border border-border bg-background p-2 text-sm text-foreground"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <div className="flex gap-2">
        <input
          aria-label="Guest name"
          placeholder="Name (invented if empty)"
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-background px-2"
        />
        <select aria-label="Booked on" value={channel} onChange={(e) => setChannel(e.target.value as ChannelName | "")} className="h-8 rounded-lg border border-border bg-background px-2">
          <option value="">Any channel</option>
          {CHANNELS.map((c) => (
            <option key={c} value={c}>
              {channelOf(c).name}
            </option>
          ))}
        </select>
      </div>
      {error && <p className="text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="h-8 cursor-pointer rounded-lg border border-foreground/20 px-3">
          Cancel
        </button>
        <button type="submit" disabled={busy} className="h-8 cursor-pointer rounded-lg bg-primary px-3 font-medium text-primary-foreground disabled:opacity-60">
          {busy ? "Creating…" : "Create and open"}
        </button>
      </div>
    </form>
  );
}
