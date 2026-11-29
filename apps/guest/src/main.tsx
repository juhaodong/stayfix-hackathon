import "@stayfix/ui/globals.css";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { ThemeProvider } from "@stayfix/ui/compound/theme-provider";
import { Toaster } from "@stayfix/ui/core/components/ui/sonner";
import { TooltipProvider } from "@stayfix/ui/core/components/ui/tooltip";

import { SHOWCASE_PATHS } from "@/lib/showcase";

import { routeTree } from "./routeTree.gen";

// The same refusal at start as in vite.config.ts: a production bundle built some other way never opens the design harness.
if (import.meta.env.VITE_FIXTURES === "1" && import.meta.env.PROD && import.meta.env.VITE_ALLOW_FIXTURES_IN_PROD !== "1")
  throw new Error("This guest app was built with VITE_FIXTURES=1 for production. Rebuild without it.");

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false } },
});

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
    <ThemeProvider attribute="class" storageKey="stayfix-guest-theme" defaultTheme="system" enableSystem disableTransitionOnChange forcedTheme={SHOWCASE_PATHS.has(location.pathname) ? "light" : undefined}>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <RouterProvider router={router} />
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
