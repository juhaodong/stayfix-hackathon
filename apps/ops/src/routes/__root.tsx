import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, Outlet, retainSearchParams, useLocation } from "@tanstack/react-router";

import { useAlerts } from "@/components/shell/notifications";
import { Shell } from "@/components/shell/shell";
import { useLocationReporting } from "@/lib/location";
import { useClockRefresh, useOpsStream } from "@/lib/ops-stream";
import { PANEL_KEYS, parsePanelSearch } from "@/lib/panel";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  // The right panel lives in the root's search params and stays while the left panel changes page.
  validateSearch: parsePanelSearch,
  search: { middlewares: [retainSearchParams([...PANEL_KEYS])] },
  errorComponent: ({ error, reset }) => (
    <div className="flex min-h-svh flex-col items-start justify-center gap-3 p-10">
      <p className="text-lg font-bold">Something went wrong</p>
      <p className="max-w-md text-muted-foreground">{error instanceof Error ? error.message : String(error)}</p>
      <button type="button" className="text-base font-medium text-primary underline" onClick={reset}>
        Try again
      </button>
    </div>
  ),
  component: AppLayout,
});

function AppLayout() {
  const queryClient = useQueryClient();
  useOpsStream(queryClient);
  useClockRefresh(queryClient);
  useLocationReporting();
  useAlerts();
  // The design harness (fixtures only) draws one design frame alone, at its size.
  const bare = useLocation({ select: (l) => l.pathname.startsWith("/design/") });
  if (bare) return <Outlet />;
  return (
    <Shell>
      <Outlet />
    </Shell>
  );
}
