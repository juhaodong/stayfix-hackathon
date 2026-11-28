import { Button } from "@stayfix/ui/core/components/ui/button";
import { createRootRoute, Outlet } from "@tanstack/react-router";

export const Route = createRootRoute({
  component: () => (
    <div className="min-h-dvh bg-muted/30">
      <Outlet />
    </div>
  ),
  errorComponent: ({ error, reset }) => (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 p-10 text-center">
      <p className="text-lg font-semibold">Something went wrong</p>
      <p className="text-sm text-muted-foreground">{error instanceof Error ? error.message : String(error)}</p>
      <Button onClick={reset}>Try again</Button>
    </div>
  ),
});
