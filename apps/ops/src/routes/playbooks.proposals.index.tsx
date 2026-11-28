import { createFileRoute, redirect } from "@tanstack/react-router";

/** /playbooks/proposals without an id: the suggestions have their own page. */
export const Route = createFileRoute("/playbooks/proposals/")({
  beforeLoad: () => {
    throw redirect({ to: "/playbooks/suggestions", replace: true });
  },
});
