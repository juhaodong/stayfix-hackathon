import type { GuestHome } from "@stayfix/contracts";
import { IdeaIcon, SlidersIcon, ThermometerIcon } from "@stayfix/ui/compound/icon";
import { Skeleton } from "@stayfix/ui/core/components/ui/skeleton";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { homeQuery, LockCard } from "@/components/lock-card";
import { StayGone } from "@/components/stay-gone";
import { useT, type Key } from "@/lib/i18n";
import { sessionQuery } from "@/lib/session";

export const Route = createFileRoute("/home")({ component: HomePage });

function HomePage() {
  const t = useT();
  const { data: session } = useQuery(sessionQuery);
  const { data: home } = useQuery({ ...homeQuery(session?.conversationId ?? ""), enabled: !!session });
  if (session === null) return <StayGone />;
  return (
    <div className="flex flex-col gap-6 px-6 pt-8 pb-8">
      <header className="flex flex-col gap-3">
        <span className="w-fit rounded-md bg-primary/10 px-2 py-1 font-mono text-xs tracking-wider text-primary uppercase">{t("home.kicker")}</span>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">{t("home.title")}</h1>
        {session && <p className="text-lg font-medium">{session.stay.unit.name}</p>}
      </header>
      {!session || !home ? (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-40 w-full rounded-2xl" />
          <Skeleton className="h-24 w-full rounded-2xl" />
        </div>
      ) : (
        <>
          {home.lock && <LockCard conversationId={session.conversationId} lock={home.lock} />}
          {home.devices.length > 0 && <Devices devices={home.devices} />}
          {!home.lock && <p className="text-sm text-muted-foreground">{t(home.lockLater ? "home.lockLater" : home.keybox ? "home.keybox" : home.devices.length ? "home.noLock" : "home.empty")}</p>}
        </>
      )}
    </div>
  );
}

const ICON = { heating: ThermometerIcon, lights: IdeaIcon, blinds: SlidersIcon } as const;
const WORD: Record<string, Key> = { on: "device.on", off: "device.off", open: "device.open", closed: "device.closed" };

function Devices({ devices }: { devices: GuestHome["devices"] }) {
  const t = useT();
  return (
    <section aria-label={t("devices.title")} className="flex flex-col gap-2">
      <h2 className="text-base font-medium">{t("devices.title")}</h2>
      <ul className="flex flex-col divide-y divide-border rounded-2xl border border-border">
        {devices.map((d) => {
          const Icon = ICON[d.kind];
          const state = d.state === null ? t("device.notSet") : d.kind === "heating" ? `${d.state} °C` : WORD[d.state] ? t(WORD[d.state]!) : d.state;
          return (
            <li key={d.id} className="flex items-center gap-3 px-4 py-3">
              <Icon className="text-muted-foreground" />
              <span className="min-w-0 flex-1 text-base">{d.name}</span>
              <span className={d.state === null ? "text-sm text-muted-foreground" : "text-sm font-medium"}>{state}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
