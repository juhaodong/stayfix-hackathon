import type { GuestSession } from "@stayfix/contracts";
import { buttonVariants } from "@stayfix/ui/core/components/ui/button";
import { Skeleton } from "@stayfix/ui/core/components/ui/skeleton";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { CalendarIcon, ChatIcon, ChevronRightIcon, KeyIcon, MapPinIcon, WifiIcon } from "@stayfix/ui/compound/icon";

import { CallUs, headlineOf } from "@/components/case-status";
import { NobodyHere } from "@/components/nobody-here";
import { CantReach, StaleLine } from "@/components/unreachable";
import { useReadFailure } from "@/lib/failing";
import { StayHero } from "@/components/stay-hero";
import { locale, useT } from "@/lib/i18n";
import { sessionQuery } from "@/lib/session";

export const Route = createFileRoute("/")({ component: StayHome });

function StayHome() {
  const { data, failureCount, failureReason, dataUpdatedAt, refetch } = useQuery(sessionQuery);
  // We cannot connect: nothing yet says so and keeps trying; a stay on screen stays, said to be
  // from when it was last current, after two failed polls or five seconds.
  const read = useReadFailure({ failureCount, failureReason, dataUpdatedAt });
  if (data === null) return <NobodyHere />;
  if (!data && read.failing) return <CantReach onRetry={() => void refetch()} />;
  if (!data) {
    return (
      <div className="space-y-6 px-6 pt-12">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-44 w-full rounded-2xl" />
        <Skeleton className="h-32 w-full rounded-2xl" />
      </div>
    );
  }
  return <Stay session={data} staleSince={read.shown ? read.since : null} />;
}

const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString(locale(), opts);

function Stay({ session, staleSince }: { session: GuestSession; staleSince: number | null }) {
  const t = useT(); // the screen follows the conversation's language
  const { stay } = session;
  const active = stay.activeCase && stay.activeCase.status !== "resolved" && stay.activeCase.status !== "closed" ? stay.activeCase : null;
  // The accent marks the status only when something is asked of the guest (confirm the fix).
  const asked = active?.stage === "confirm";
  const headline = active ? headlineOf(active) : null;
  return (
    <div className="flex flex-col gap-8 px-6 pt-12 pb-8">
      {staleSince && <StaleLine since={staleSince} className="-mb-4 flex items-start gap-2 text-sm text-warning" />}
      <h1 className="font-heading text-lg font-semibold tracking-tight">{t("stay.title", { city: stay.unit.city })}</h1>

      {/* An open problem is this screen's key thing, said once: its headline and line; tapping opens Help. */}
      {active && headline && (
        <section className="flex flex-col gap-4 animate-in fade-in slide-in-from-top-2">
          <Link
            to="/chat"
            className="-mx-4 -my-3 flex items-center gap-3 rounded-2xl px-4 py-3 transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-muted"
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

      <StayHero stay={stay} />

      {/* On the first screen above the tab bar. With a problem open it is the quiet action. */}
      <Link
        to="/chat"
        className={cn(
          active
            ? "inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-foreground/20 bg-background text-base font-medium text-foreground transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
            : cn(buttonVariants({ size: "lg" }), "h-12 w-full gap-2 rounded-xl text-base"),
        )}
      >
        <ChatIcon /> {t("stay.tellUs")}
      </Link>

      <section className="flex flex-col gap-6">
        <div className="flex flex-col gap-2 text-sm text-muted-foreground">
          <h2 className="text-lg font-semibold text-foreground">{t("stay.gettingIn")}</h2>
          <span className="flex items-center gap-2">
            <MapPinIcon className="shrink-0" /> {stay.unit.address} · {t("stay.floor", { n: String(stay.unit.floor) })}
          </span>
          <span className="flex items-center gap-2">
            <CalendarIcon className="shrink-0" /> {t("stay.checkOut", { when: fmt(stay.reservation.checkOut, { weekday: "long", hour: "2-digit", minute: "2-digit" }) })}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-6 text-sm">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="flex items-center gap-2 text-muted-foreground">
              <KeyIcon /> {t("stay.doorCode")}
            </span>
            <span className="text-base font-medium tracking-widest tabular-nums">{stay.unit.access.code ?? t("stay.onArrival")}</span>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <span className="flex items-center gap-2 text-muted-foreground">
              <WifiIcon /> Wi-Fi
            </span>
            <span className="break-words text-muted-foreground">{stay.unit.wifi.ssid}</span>
            <span className="break-words font-medium">{stay.unit.wifi.password ?? t("stay.onArrival")}</span>
          </div>
        </div>
      </section>

      {stay.unit.houseRules.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{t("stay.houseRules")}</h2>
          <ul className="flex flex-col gap-2 text-sm text-muted-foreground">
            {stay.unit.houseRules.slice(0, 4).map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
