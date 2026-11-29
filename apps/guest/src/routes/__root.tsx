import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { createRootRouteWithContext, Link, Navigate, Outlet, useRouterState } from "@tanstack/react-router";
import { CalendarIcon, ChatIcon, HomeIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";

import { DemoBar } from "@/components/demo-bar";
import { FRAME_ID } from "@/components/overlay";
import { TryOnPhone } from "@/components/try-on-phone";

import { setLanguage, useT } from "@/lib/i18n";
import { useOutboxRunner } from "@/lib/outbox";
import { SHOWCASE_PATHS } from "@/lib/showcase";
import { demoTarget, sessionQuery } from "@/lib/session";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  errorComponent: ({ error, reset }) => (
    <div className="flex min-h-svh flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-lg font-semibold">Something went wrong</p>
      <p className="max-w-md text-sm text-muted-foreground">{error instanceof Error ? error.message : String(error)}</p>
      <button className="rounded-md border px-3 py-2 text-sm" onClick={reset}>
        Try again
      </button>
    </div>
  ),
  component: RootLayout,
});

/** Messages queued while Fixie answered go out from here, whichever screen is open. */
function OutboxRunner() {
  const { data } = useQuery(sessionQuery);
  useOutboxRunner(data?.conversationId ?? null);
  // The app's own words follow the conversation's language; before the guest has written, their profile's.
  const lang = data ? (data.language ?? data.stay.reservation.language) : null;
  useEffect(() => {
    if (lang) setLanguage(lang);
  }, [lang]);
  // Back from the background: the short-lived URL token may have run out, so the session (and its tokens) is read again.
  const queryClient = useQueryClient();
  useEffect(() => {
    const onVisible = () => document.visibilityState === "visible" && void queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey });
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [queryClient]);
  return null;
}

/** A phone-sized shell: the guest app is a skin; only the chat agent is real. */
function RootLayout() {
  const t = useT();
  // The design harness draws a phone alone: no shell, no session, no outbox.
  const design = useRouterState({ select: (s) => import.meta.env.VITE_FIXTURES === "1" && s.location.pathname.startsWith("/design/") });
  const showcase = useRouterState({ select: (s) => SHOWCASE_PATHS.has(s.location.pathname) });
  const onStart = useRouterState({ select: (s) => s.location.pathname === "/start" });
  const { data: session } = useQuery({ ...sessionQuery, enabled: !onStart && !design && !showcase });
  if (design || showcase) return <Outlet />;
  // No stay chosen yet in this tab: the start page offers one.
  if (!onStart && !demoTarget()) return <Navigate to="/start" replace />;
  return (
    <>
      <OutboxRunner />
      <div className="flex min-h-dvh flex-col items-center justify-center bg-muted/40">
        {!onStart && <DemoBar />}
        {/* The phone column stays where it is; the QR panel sits beside it, outside the flow. */}
        <div className="relative w-full max-w-[420px]">
          <div
            id={FRAME_ID}
            className={cn(
              "relative flex w-full max-w-[420px] flex-col overflow-hidden bg-background sm:rounded-4xl sm:border",
              onStart ? "h-dvh sm:h-[min(860px,calc(100dvh-2rem))]" : "h-[calc(100dvh-2.5rem)] sm:h-[min(860px,calc(100dvh-4rem))]",
            )}
          >
            <main className="flex-1 overflow-y-auto">
              <Outlet />
            </main>
            {!onStart && (
              <nav className="grid grid-cols-3 border-t bg-background pt-2 pb-3 text-sm">
                <Tab to="/" icon={<CalendarIcon />} label={t("tab.reservation")} />
                <Tab to="/chat" icon={<ChatIcon />} label={t("tab.messages")} />
                <Tab to="/home" icon={<HomeIcon />} label={t("tab.home")} />
              </nav>
            )}
          </div>
          {(onStart || session) && <TryOnPhone className="absolute top-1/2 left-full ml-20 -translate-y-1/2" />}
        </div>
      </div>
    </>
  );
}

function Tab({ to, icon, label }: { to: string; icon: React.ReactNode; label: string }) {
  return (
    <Link
      to={to}
      className="flex flex-col items-center gap-1 text-muted-foreground [&.active]:font-medium [&.active]:text-foreground"
      activeOptions={{ exact: true }}
    >
      {icon}
      {label}
    </Link>
  );
}
