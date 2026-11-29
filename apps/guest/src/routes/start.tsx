import type { ChannelName, GuestSituation } from "@stayfix/contracts";
import { Button } from "@stayfix/ui/core/components/ui/button";
import { Skeleton } from "@stayfix/ui/core/components/ui/skeleton";
import { ChevronRightIcon } from "@stayfix/ui/compound/icon";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { api, ApiError, retryWhileUnreachable } from "@/lib/api";
import { channelOf } from "@/lib/channel";
import { enterStay } from "@/lib/session";

export const Route = createFileRoute("/start")({
  validateSearch: (s: Record<string, unknown>): { handoff?: string; gone?: 1 } => ({ ...(typeof s.handoff === "string" ? { handoff: s.handoff } : {}), ...(s.gone ? { gone: 1 as const } : {}) }),
  component: StartPage,
});

const CHANNELS: ChannelName[] = ["airbnbOfficial", "bookingcom", "expedia", "direct"];

/**
 * The demo's start: guests never sign in, so one picks who to be. A new guest arriving today in
 * an empty apartment, or one of the data pack's prepared situations.
 */
function StartPage() {
  const { handoff, gone } = Route.useSearch();
  if (handoff) return <Handoff code={handoff} />;
  return <Choose gone={!!gone} />;
}

/** Opened from the desktop's QR code: the one-time code names the stay, which opens here with its own session. */
function Handoff({ code }: { code: string }) {
  const [error, setError] = useState<string | null>(null);
  // The code works once: a second run of the effect (React's dev double run) must not spend it again.
  const tried = useRef(false);
  useEffect(() => {
    if (tried.current) return;
    tried.current = true;
    api<{ reservationId: string }>("/guest/handoff/redeem", { method: "POST", body: JSON.stringify({ code }) })
      .then((r) => enterStay(r.reservationId))
      .catch((e: unknown) => setError(e instanceof ApiError && e.said ? e.said : "This code could not be used. Scan the new one on the screen."));
  }, [code]);
  return (
    <div className="flex flex-col gap-3 px-5 pt-16 text-center">
      {error ? (
        <>
          <p className="text-lg font-semibold">{error}</p>
          <a href="/start" className="text-base font-medium underline underline-offset-2">
            Choose a guest instead
          </a>
        </>
      ) : (
        <p className="text-lg font-semibold">Opening your stay…</p>
      )}
    </div>
  );
}

function Choose({ gone }: { gone: boolean }) {
  const { data: situations, isLoading } = useQuery({
    queryKey: ["guest-situations"],
    queryFn: () => api<GuestSituation[]>("/guest/situations"),
    staleTime: 5 * 60_000,
    retry: retryWhileUnreachable,
  });
  return (
    <div className="flex flex-col gap-8 px-5 pt-8 pb-8">
      <header className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Try the guest agent</h1>
        {gone && (
          <p role="status" className="mt-2 rounded-xl bg-muted px-3 py-2 text-sm">
            The stay you had open is no longer here: the demo was reset. Choose who you are again.
          </p>
        )}
      </header>

      <NewGuest />

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Try a prepared situation</h2>
        <p className="-mt-2 text-sm text-muted-foreground">Guests from the challenge data, at the moment their problem starts.</p>
        {isLoading && [0, 1, 2].map((i) => <Skeleton key={i} className="h-24 w-full rounded-2xl" />)}
        <ul className="flex flex-col gap-3">
          {(situations ?? []).map((s) => (
            <li key={`${s.id}-${s.reservationId}`}>
              <button
                type="button"
                onClick={() => enterStay(s.reservationId)}
                className="flex w-full cursor-pointer items-start gap-3 rounded-2xl border border-border bg-background p-4 text-left transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="font-mono text-xs tracking-wider text-muted-foreground uppercase">
                    {s.id} · {s.guest} · {s.apartment}, {s.city}
                  </span>
                  <span className="text-base font-medium">{s.title}</span>
                  <span className="line-clamp-2 text-sm text-muted-foreground">{s.about}</span>
                </span>
                <ChevronRightIcon className="mt-6 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

const FULL = "All demo apartments are taken right now. Try a prepared situation below, or come back after the next reset.";

function NewGuest() {
  const [name, setName] = useState("");
  const [channel, setChannel] = useState<ChannelName | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [full, setFull] = useState<string | null>(null);
  const create = async () => {
    setBusy(true);
    setError(null);
    setFull(null);
    try {
      const made = await api<{ reservationId: string }>("/guest/new-stay", { method: "POST", body: JSON.stringify({ ...(name.trim() ? { name: name.trim() } : {}), ...(channel ? { channel } : {}) }) });
      enterStay(made.reservationId);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setFull(e.said ?? FULL);
      else setError(e instanceof ApiError && (e.status === 422 || e.status === 403) ? (e.said ?? "Not possible right now.") : "The new guest was not created. Try again.");
      setBusy(false);
    }
  };
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-border p-4">
      <h2 className="text-lg font-semibold">Start as a new guest</h2>
      <p className="-mt-2 text-sm text-muted-foreground">A stay of two nights from today in an empty apartment, with your name.</p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Your name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Invented if empty" className="h-11 rounded-xl border border-border bg-background px-3 text-base" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Booked on</span>
          <select value={channel} onChange={(e) => setChannel(e.target.value as ChannelName | "")} className="h-11 rounded-xl border border-border bg-background px-3 text-base">
            <option value="">Any channel</option>
            {CHANNELS.map((c) => (
              <option key={c} value={c}>
                {channelOf(c).name}
              </option>
            ))}
          </select>
        </label>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {full && (
          <p role="status" className="rounded-xl bg-muted px-3 py-2 text-sm">
            {full}
          </p>
        )}
        <Button type="submit" size="lg" className="h-12 rounded-xl text-base" disabled={busy}>
          {busy ? "Creating your stay…" : "Start"}
        </Button>
      </form>
    </section>
  );
}
