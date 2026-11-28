import "@stayfix/ui/globals.css";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { ThemeProvider } from "@stayfix/ui/compound/theme-provider";
import { TooltipProvider } from "@stayfix/ui/core/components/ui/tooltip";

import { onBack, refetchOnBack, retryDelay } from "./lib/reach";
import { routeTree } from "./routeTree.gen";

const queryClient = new QueryClient({
  // A failed read waits a little longer each time it tries again: 2 s, 4 s, 8 s … 30 s.
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retryDelay } },
});
// The server answers again after failing: what failed or is stale is fetched again (nothing in
// flight is cancelled), so every screen fills by itself.
onBack(() => void refetchOnBack(queryClient));

const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: "intent",
  defaultPreloadStaleTime: 0,
  scrollRestoration: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider attribute="class" storageKey="stayfix-ops-theme" defaultTheme="system" enableSystem disableTransitionOnChange>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
