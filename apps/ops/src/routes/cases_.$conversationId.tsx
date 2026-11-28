import { createFileRoute, redirect } from "@tanstack/react-router";

import { caseIdForConversation } from "@/lib/queries";

/** A conversation's link: its case opens on the right of Cases, both panels shown. */
export const Route = createFileRoute("/cases_/$conversationId")({
  beforeLoad: async ({ params }) => {
    const caseId = await caseIdForConversation(params.conversationId).catch(() => null);
    throw redirect({ to: "/cases", search: caseId ? { case: caseId, tab: "chat", doc: undefined, chat: undefined, fixie: undefined, view: undefined } : {}, replace: true });
  },
});
