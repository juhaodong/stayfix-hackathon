import { BoardIcon, CalendarIcon, UserIcon } from "@stayfix/ui/compound/icon";
import { PersonAvatar } from "@stayfix/ui/compound/person-avatar";
import { PhoneFrame, TryOnPhone } from "@stayfix/ui/compound/phone-frame";
import { Toaster } from "@stayfix/ui/core/components/ui/sonner";
import { cn } from "@stayfix/ui/lib/utils";
import type { SignInPerson } from "@stayfix/contracts";
import { useQuery } from "@tanstack/react-query";
import { createRootRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import { FOCUS_RING, PageTitle, PrimaryButton, ROW } from "@/components/ui";
import { peopleQuery } from "@/lib/api";
import { useLive } from "@/lib/live";
import { useLocationReporting } from "@/lib/location";
import { askedFor, signIn, useMe } from "@/lib/session";

export const Route = createRootRoute({
  component: Root,
  errorComponent: ({ error, reset }) => (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 p-10 text-center">
      <p className="text-lg font-semibold">Something went wrong</p>
      <p className="text-sm text-muted-foreground">{error instanceof Error ? error.message : String(error)}</p>
      <PrimaryButton onClick={reset}>Try again</PrimaryButton>
    </div>
  ),
});

function Root() {
  const who = useMe();
  const asked = askedFor();
  return (
    <PhoneFrame aside={<TryOnPhone url={`${window.location.origin}/`} line="Scan to open the field app on your phone." />}>
      {!who || (asked && asked !== who.id) ? <SignIn /> : <SignedIn />}
      {/* Toasts sit in the frame on a wide screen, above the tab bar. */}
      <Toaster className="toaster group sm:!absolute" offset={{ bottom: 80 }} mobileOffset={{ bottom: 80 }} />
    </PhoneFrame>
  );
}

function SignedIn() {
  useLive();
  useLocationReporting();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const chat = path.endsWith("/chat");
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <main className={cn("min-h-0 flex-1", chat ? "flex flex-col" : "overflow-y-auto")}>
        <Outlet />
      </main>
      {!chat && (
        <nav aria-label="Main" className="grid shrink-0 grid-cols-3 border-t border-border pb-[env(safe-area-inset-bottom)]">
          <Tab to="/" icon={<BoardIcon />} label="Jobs" active={path === "/" || path.startsWith("/jobs")} />
          <Tab to="/day" icon={<CalendarIcon />} label="My day" active={path === "/day"} />
          <Tab to="/me" icon={<UserIcon />} label="Me" active={path === "/me"} />
        </nav>
      )}
    </div>
  );
}

function Tab({ to, icon, label, active }: { to: "/" | "/day" | "/me"; icon: ReactNode; label: string; active: boolean }) {
  return (
    <Link
      to={to}
      aria-current={active ? "page" : undefined}
      className={cn("flex h-16 flex-col items-center justify-center gap-1 text-sm", active ? "font-semibold text-foreground" : "text-muted-foreground hover:text-foreground", FOCUS_RING)}
    >
      {icon}
      {label}
    </Link>
  );
}

/** Who signs in, by what they do: the outside partners first (the field app is theirs), then the office. */
const GROUPS: { type: SignInPerson["type"]; title: string; line: (team: string | null) => string }[] = [
  { type: "Technician", title: "Technicians", line: (team) => (team ? `Technician · works for ${team}` : "Technician") },
  { type: "Cleaner", title: "Cleaners", line: (team) => (team ? `Cleaner · ${team}` : "Cleaner") },
  { type: "Employee", title: "Office", line: (team) => team ?? "Colleague" },
];

function SignIn() {
  const { data: list, error } = useQuery({ ...peopleQuery(), retry: true });
  const people = list ?? [];
  const asked = askedFor();
  useEffect(() => {
    const found = asked ? people.find((p) => p.id === asked) : undefined;
    if (found) signIn(found);
  }, [asked, list]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto bg-background px-6 pt-12 pb-8">
      <PageTitle title="StayFix field app" line="Who are you? Your jobs, your day and your location follow this choice." />
      {error && !list && <p className="text-sm text-destructive">Can't reach the server. Trying again…</p>}
      {!list && !error && <p className="text-sm text-muted-foreground">Loading who can sign in…</p>}
      {GROUPS.map((g) => {
        const inIt = people.filter((p) => p.type === g.type);
        if (!inIt.length) return null;
        return (
          <section key={g.type} className="flex flex-col gap-2">
            <h2 className="text-sm font-medium text-muted-foreground">{g.title}</h2>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {inIt.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => signIn(p)} className={cn(ROW, "w-full cursor-pointer text-left")}>
                    <PersonAvatar name={p.name} className="size-10" />
                    <span className="flex flex-col">
                      <span className="text-base font-medium">{p.name}</span>
                      <span className="text-sm text-muted-foreground">{g.line(p.team)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
