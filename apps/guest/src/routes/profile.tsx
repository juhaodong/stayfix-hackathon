import type { GuestSafeContext } from "@stayfix/contracts";
import { Skeleton } from "@stayfix/ui/core/components/ui/skeleton";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { CalendarRangeIcon, HashIcon, UsersIcon } from "@stayfix/ui/compound/icon";
import type { ReactNode } from "react";

import { NobodyHere } from "@/components/nobody-here";
import { CantReach } from "@/components/unreachable";
import { useReadFailure } from "@/lib/failing";
import { locale, useT } from "@/lib/i18n";
import { sessionQuery } from "@/lib/session";

export const Route = createFileRoute("/profile")({ component: Profile });

/**
 * Mock profile: the booking as the guest knows it. No settings that do nothing: language and
 * updates come back when they work end to end.
 */
function Profile() {
  const { data, failureCount, failureReason, dataUpdatedAt, refetch } = useQuery(sessionQuery);
  const read = useReadFailure({ failureCount, failureReason, dataUpdatedAt });
  if (data === null) return <NobodyHere />;
  if (!data && read.failing) return <CantReach onRetry={() => void refetch()} />;
  if (!data) {
    return (
      <div className="space-y-6 px-6 pt-12">
        <Skeleton className="size-16 rounded-full" />
        <Skeleton className="h-40 w-full rounded-2xl" />
      </div>
    );
  }
  return <ProfileView stay={data.stay} />;
}

function ProfileView({ stay }: { stay: GuestSafeContext }) {
  const { reservation: r } = stay;
  const initials = r.guestName
    .split(" ")
    .map((w) => w[0])
    .slice(0, 2)
    .join("");
  const t = useT();
  const day = (iso: string) => new Date(iso).toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short" });

  return (
    <div className="flex flex-col gap-8 px-6 pt-12 pb-8">
      <header className="flex items-center gap-4">
        <div className="flex size-16 shrink-0 items-center justify-center rounded-full bg-muted font-heading text-lg font-semibold">{initials}</div>
        <h1 className="font-heading text-lg font-semibold tracking-tight">{r.guestName}</h1>
      </header>

      <section className="flex flex-col">
        <Row icon={<HashIcon />} label={t("profile.booking")} value={r.code} />
        <Row icon={<CalendarRangeIcon />} label={t("profile.dates")} value={`${day(r.checkIn)} – ${day(r.checkOut)}`} />
        <Row icon={<UsersIcon />} label={t("profile.guests")} value={r.guests} />
      </section>
    </div>
  );
}

function Row({ icon, label, value }: { icon: ReactNode; label: string; value: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center gap-3 py-2 text-sm">
      <span className="text-muted-foreground">{icon}</span>
      <span className="flex-1 text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}
