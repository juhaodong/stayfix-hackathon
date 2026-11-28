import { createFileRoute, redirect } from "@tanstack/react-router";

/** The console opens on Cases: the groups and the open group. */
export const Route = createFileRoute("/")({
  beforeLoad: () => {
    throw redirect({ to: "/cases" });
  },
});
