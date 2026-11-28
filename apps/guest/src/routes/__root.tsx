import { useQuery, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { createRootRouteWithContext, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { ChatIcon, HomeIcon, UserIcon } from "@stayfix/ui/compound/icon";

import { setLanguage, useT } from "@/lib/i18n";
import { useOutboxRunner } from "@/lib/outbox";
import { sessionQuery } from "@/lib/session";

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
  return null;
}

/** A phone-sized shell: the guest app is a skin; only the chat agent is real. */
function RootLayout() {
  const t = useT();
  // The design harness draws a phone alone: no shell, no session, no outbox.
  const design = useRouterState({ select: (s) => import.meta.env.VITE_FIXTURES === "1" && s.location.pathname.startsWith("/design/") });
  if (design) return <Outlet />;
  return (
    <>
      <OutboxRunner />
      <div className="min-h-dvh bg-muted/40 flex items-center justify-center">
        <div className="relative flex h-dvh w-full max-w-[420px] flex-col overflow-hidden bg-background sm:h-[min(860px,calc(100dvh-2rem))] sm:rounded-4xl sm:border">
          <main className="flex-1 overflow-y-auto">
            <Outlet />
          </main>
          <nav className="grid grid-cols-3 border-t bg-background pt-2 pb-3 text-sm">
            <Tab to="/" icon={<HomeIcon />} label={t("tab.stay")} />
            <Tab to="/chat" icon={<ChatIcon />} label={t("tab.help")} />
            <Tab to="/profile" icon={<UserIcon />} label={t("tab.profile")} />
          </nav>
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
