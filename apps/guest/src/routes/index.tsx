import type { GuestBooking, GuestExtraOffer, GuestSafeContext, GuestSession } from "@stayfix/contracts";
import { Skeleton } from "@stayfix/ui/core/components/ui/skeleton";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChatIcon, ChevronDownIcon, ChevronRightIcon, CloseIcon, KeyIcon, PhoneIcon } from "@stayfix/ui/compound/icon";
import { useState, type ReactNode } from "react";

import { CallUs, headlineOf } from "@/components/case-status";
import { NobodyHere } from "@/components/nobody-here";
import { CantReach, StaleLine } from "@/components/unreachable";
import { channelOf } from "@/lib/channel";
import { useReadFailure } from "@/lib/failing";
import { locale, useT } from "@/lib/i18n";
import { outbox } from "@/lib/outbox";
import { sessionQuery } from "@/lib/session";

export const Route = createFileRoute("/")({ component: ReservationPage });

function ReservationPage() {
  const { data, failureCount, failureReason, dataUpdatedAt, refetch } = useQuery(sessionQuery);
  const read = useReadFailure({ failureCount, failureReason, dataUpdatedAt });
  if (data === null) return <NobodyHere />;
  if (!data && read.failing) return <CantReach onRetry={() => void refetch()} />;
  if (!data) {
    return (
      <div className="space-y-6 px-6 pt-10">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-24 w-full rounded-2xl" />
        <Skeleton className="h-32 w-full rounded-2xl" />
      </div>
    );
  }
  return <Reservation session={data} staleSince={read.shown ? read.since : null} />;
}

const day = (date: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) => new Date(`${date}T12:00:00`).toLocaleDateString(locale(), opts);
const money = (amount: number, currency: string) => new Intl.NumberFormat(locale(), { style: "currency", currency, maximumFractionDigits: amount % 1 ? 2 : 0 }).format(amount);
const isParking = (name: string) => /park|garage/i.test(name);

function Reservation({ session, staleSince }: { session: GuestSession; staleSince: number | null }) {
  const t = useT();
  const navigate = useNavigate();
  const [guide, setGuide] = useState(false);
  const { stay, booking } = session;
  const channel = channelOf(booking?.channel);
  const active = stay.activeCase && stay.activeCase.status !== "resolved" && stay.activeCase.status !== "closed" ? stay.activeCase : null;
  const asked = active?.stage === "confirm";
  const headline = active ? headlineOf(active) : null;
  const parking = booking?.extras.filter((e) => isParking(e.name)) ?? [];
  const ask = (text: string) => {
    outbox.enqueue(session.conversationId, text, []);
    void navigate({ to: "/chat" });
  };
  const codesShown = !!(stay.unit.access.code || stay.unit.access.keyboxCode);

  return (
    <div className="flex flex-col px-6 pt-8 pb-8">
      {staleSince && <StaleLine since={staleSince} className="mb-4 flex items-start gap-2 text-sm text-warning" />}

      {active && headline && (
        <section className="mb-6 flex flex-col gap-3 animate-in fade-in slide-in-from-top-2">
          <Link
            to="/chat"
            className="-mx-4 flex items-center gap-3 rounded-2xl bg-muted px-4 py-3 transition-colors outline-none hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <headline.icon className={cn("shrink-0 self-start", asked ? "text-primary" : "text-muted-foreground")} />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className={cn("text-base font-medium", asked && "text-primary")}>{headline.title}</span>
              {active.guestStatus && <span className="text-sm text-muted-foreground">{active.guestStatus}</span>}
            </span>
            <ChevronRightIcon className="shrink-0 text-muted-foreground" />
          </Link>
          {active.callUs && <CallUs phone={active.callUs} className="self-start" />}
        </section>
      )}

      <header className="flex flex-col gap-3">
        <span className="flex items-center gap-2">
          <span className="rounded-md bg-primary/10 px-2 py-1 font-mono text-xs tracking-wider text-primary uppercase">{t("kicker.stay")}</span>
          {booking && (
            <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <span aria-hidden className="size-2.5 rounded-full bg-foreground" style={channel.accent ? { backgroundColor: channel.accent } : undefined} />
              {t("res.bookedOn", { channel: channel.name })}
            </span>
          )}
        </span>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">{t("trip.title")}</h1>
        <div>
          <p className="text-lg font-medium">{stay.unit.name}</p>
          <p className="text-sm text-muted-foreground">{stay.unit.address}</p>
        </div>
      </header>

      {booking && (
        <div className="mt-6 grid grid-cols-2 border-y border-border">
          <When label={t("res.checkIn")} date={day(booking.arrivalDate)} time={booking.checkInTime} />
          <When label={t("res.checkOut")} date={day(booking.departureDate)} time={booking.checkOutTime} className="border-l border-border pl-4" />
        </div>
      )}

      <div className="mt-4 flex flex-col">
        <Fold kicker={t("access.kicker")} title={t("access.title")} sub={t("access.sub")} open>
          {stay.unit.locationInBuilding && <p className="text-sm text-muted-foreground">{stay.unit.locationInBuilding}</p>}
          {!codesShown && booking && <p className="text-sm text-muted-foreground">{t("access.codesLater", { day: day(booking.arrivalDate) })}</p>}
          <button
            type="button"
            onClick={() => setGuide(true)}
            className="inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary text-base font-medium text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <KeyIcon /> {t("access.see")}
          </button>
        </Fold>

        {(parking.length > 0 || stay.unit.parking) && (
          <Fold kicker={t("parking.kicker")} title={t("parking.title")} sub={parking.map((p) => p.name).join(", ") || stay.unit.parking?.split("\n")[0] || ""}>
            {parking.map((p) => (
              <Booked key={p.name} name={p.name} amount={money(p.amount, p.currency)} />
            ))}
            {stay.unit.parking && <p className="text-sm whitespace-pre-line text-muted-foreground">{stay.unit.parking}</p>}
          </Fold>
        )}

        {booking && (booking.earlyCheckIn || booking.lateCheckOut || booking.extras.length > 0) && (
          <Fold kicker={t("upgrade.kicker")} title={t("upgrade.title")} sub={t("upgrade.sub")}>
            {booking.earlyCheckIn && (
              <Extra title={t("extras.early")} offer={booking.earlyCheckIn} line={(at) => t("extras.earlyFrom", { time: at, usual: booking.checkInTime })} onAsk={(at) => ask(t("extras.askEarly", { time: at }))} />
            )}
            {booking.lateCheckOut && (
              <Extra title={t("extras.late")} offer={booking.lateCheckOut} line={(at) => t("extras.lateUntil", { time: at, usual: booking.checkOutTime })} onAsk={(at) => ask(t("extras.askLate", { time: at }))} />
            )}
            {booking.extras.map((e) => (
              <Booked key={e.name} name={e.name} amount={money(e.amount, e.currency)} />
            ))}
          </Fold>
        )}

        <Fold kicker={t("know.kicker")} title={t("know.title")} sub={t("know.sub")}>
          <Facts title={t("wifi.title")}>
            <Fact label={t("wifi.network")} value={stay.unit.wifi.ssid || "–"} />
            <Fact label={t("wifi.password")} value={stay.unit.wifi.password ?? <span className="font-normal text-muted-foreground">{t("wifi.later")}</span>} />
          </Facts>
          {booking && (
            <Facts title={t("know.times")}>
              <p className="text-sm">{t("know.arrival", { time: booking.checkInTime })}</p>
              <p className="text-sm">{t("know.departure", { time: booking.checkOutTime })}</p>
            </Facts>
          )}
          {stay.unit.houseRules.length > 0 && (
            <Facts title={t("stay.houseRules")}>
              <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
                {stay.unit.houseRules.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </Facts>
          )}
        </Fold>

        <Fold kicker={t("resd.kicker")} title={t("resd.title")} sub={t("resd.sub")}>
          <dl className="grid grid-cols-2 gap-4 text-sm">
            <Fact label={t("resd.name")} value={stay.reservation.guestName} />
            <Fact label={t("resd.guests")} value={stay.reservation.guests} />
            <Fact label={t("res.booking")} value={stay.reservation.code} />
            {booking && <Fact label={t("res.bookedOn", { channel: "" }).trim()} value={channel.name} />}
          </dl>
        </Fold>

        {booking && (
          <Fold kicker={t("pay.kicker")} title={t("pay.title")} sub={t("pay.sub")}>
            <p className="flex justify-between text-base font-medium">
              <span>{t("res.total")}</span>
              <span>{money(booking.total.amount, booking.total.currency)}</span>
            </p>
            <p className="flex justify-between text-sm text-muted-foreground">
              <span>
                {t("pay.stay")} · {booking.nights === 1 ? t("res.night") : t("res.nights", { n: String(booking.nights) })}
              </span>
            </p>
          </Fold>
        )}

        <Fold kicker={t("help.kicker")} title={t("help.title")} sub={t("help.sub")} open>
          <p className="text-base font-medium">{t("report.title")}</p>
          <p className="text-sm text-muted-foreground">{t("report.text")}</p>
          <div className="grid grid-cols-2 gap-3">
            <Link to="/chat" className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-primary text-base font-medium text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50">
              <ChatIcon /> {t("report.chat")}
            </Link>
            <Link
              to="/chat"
              search={{ call: 1 }}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-foreground/20 bg-background text-base font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <PhoneIcon /> {t("report.call")}
            </Link>
          </div>
          {(stay.unit.faqs?.length ?? 0) > 0 && (
            <div className="flex flex-col gap-2 pt-2">
              <p className="text-base font-medium">{t("faq.title")}</p>
              {stay.unit.faqs!.slice(0, 6).map((f) => (
                <details key={f.title} className="rounded-xl bg-muted px-4 py-3 text-sm">
                  <summary className="cursor-pointer font-medium">{f.title}</summary>
                  <p className="mt-2 whitespace-pre-line text-muted-foreground">{f.text}</p>
                </details>
              ))}
            </div>
          )}
        </Fold>
      </div>

      {guide && <CheckInGuide stay={stay} booking={booking} onClose={() => setGuide(false)} />}
    </div>
  );
}

function When({ label, date, time, className }: { label: string; date: string; time: string; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-1 py-4", className)}>
      <span className="font-mono text-xs tracking-wider text-muted-foreground uppercase">{label}</span>
      <span className="text-lg font-medium">{date}</span>
      <span className="font-mono text-sm text-muted-foreground">{time}</span>
    </div>
  );
}

/** One section of the page: a kicker, its title and a line; opens to its content. */
function Fold({ kicker, title, sub, open = false, children }: { kicker: string; title: string; sub: string; open?: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(open);
  return (
    <section className="border-b border-border py-5">
      <button type="button" aria-expanded={shown} onClick={() => setShown((v) => !v)} className="flex w-full cursor-pointer items-start gap-3 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-center gap-2 font-mono text-xs tracking-wider text-muted-foreground uppercase">
            <span aria-hidden className="size-1.5 rounded-full bg-primary" />
            {kicker}
          </span>
          <span className="text-lg font-semibold">{title}</span>
          {sub && <span className="text-sm text-muted-foreground">{sub}</span>}
        </span>
        <ChevronDownIcon className={cn("mt-6 shrink-0 text-muted-foreground transition-transform", shown && "rotate-180")} />
      </button>
      {shown && <div className="mt-4 flex flex-col gap-4 animate-in fade-in">{children}</div>}
    </section>
  );
}

function Facts({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-base font-medium">{title}</p>
      <dl className="grid grid-cols-2 gap-4 text-sm">{children}</dl>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium break-words">{value}</dd>
    </div>
  );
}

function Booked({ name, amount }: { name: string; amount: string }) {
  const t = useT();
  return (
    <div className="flex items-center gap-3">
      <span className="min-w-0 flex-1 text-base font-medium">{name}</span>
      <span className="text-sm text-muted-foreground">{amount}</span>
      <span className="rounded-md bg-primary/10 px-2 py-0.5 font-mono text-xs tracking-wider text-primary uppercase">{t("booked")}</span>
    </div>
  );
}

function Extra({ title, offer, line, onAsk }: { title: string; offer: GuestExtraOffer; line: (at: string) => string; onAsk: (at: string) => void }) {
  const t = useT();
  return (
    <div className="flex items-center gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-base font-medium">{title}</span>
        <span className="text-sm text-muted-foreground">{offer.at ? line(offer.at) : offer.cleaningAt ? t("extras.cleaning", { time: offer.cleaningAt }) : t("extras.no")}</span>
      </div>
      {offer.at && (
        <button
          type="button"
          onClick={() => onAsk(offer.at!)}
          className="h-9 shrink-0 cursor-pointer rounded-lg border border-foreground/20 bg-background px-4 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {t("extras.ask")}
        </button>
      )}
    </div>
  );
}

/** The steps from the gate to the apartment door, over the page; codes only in their window. */
function CheckInGuide({ stay, booking, onClose }: { stay: GuestSafeContext; booking?: GuestBooking; onClose: () => void }) {
  const t = useT();
  const later = booking ? t("guide.codeLater", { day: day(booking.arrivalDate) }) : t("stay.onArrival");
  return (
    <div role="dialog" aria-modal="true" aria-label={t("guide.title")} className="absolute inset-0 z-20 flex flex-col bg-background animate-in fade-in slide-in-from-bottom-4">
      <header className="flex items-start gap-3 border-b border-border px-6 pt-8 pb-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold">{t("guide.title")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("guide.intro")}</p>
        </div>
        <button type="button" aria-label={t("close")} onClick={onClose} className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-muted outline-none hover:bg-foreground/10 focus-visible:ring-3 focus-visible:ring-ring/50">
          <CloseIcon />
        </button>
      </header>
      <div className="flex-1 overflow-y-auto px-6 py-6">
        <p className="mb-6 text-sm text-muted-foreground">
          {stay.unit.address}
          {stay.unit.locationInBuilding ? ` · ${stay.unit.locationInBuilding}` : ""}
        </p>
        <ol className="flex flex-col gap-6">
          {(stay.unit.checkInSteps ?? []).map((s, i) => (
            <li key={`${i}-${s.title}`} className="flex gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">{i + 1}</span>
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-base font-medium">{s.title}</span>
                <span className="text-sm text-muted-foreground">{s.text}</span>
                {s.code === "door" && <Code label={t("guide.yourCode")} value={stay.unit.access.code} later={later} />}
                {s.code === "keybox" && <Code label={t("guide.keybox")} value={stay.unit.access.keyboxCode ?? null} later={later} />}
                {s.code === "wifi" && stay.unit.wifi.password && <Code label={stay.unit.wifi.ssid} value={stay.unit.wifi.password} later={later} />}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function Code({ label, value, later }: { label: string; value: string | null; later: string }) {
  return (
    <span className="mt-1 flex items-center gap-2 text-sm">
      <KeyIcon className="shrink-0 text-muted-foreground" />
      {value ? (
        <>
          <span className="text-muted-foreground">{label}</span>
          <span className="rounded-md bg-muted px-2 py-0.5 text-base font-semibold tracking-widest tabular-nums">{value}</span>
        </>
      ) : (
        <span className="text-muted-foreground">{later}</span>
      )}
    </span>
  );
}
