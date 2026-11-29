import { cn } from "@stayfix/ui/lib/utils";
import { lazy, Suspense } from "react";

import { HEAD, HEAD_TOP } from "@/components/shell/panel";

import { isPeekPage, useBoardQuery, usePanel } from "@/lib/panel";
import { boardCasesQuery } from "@/lib/queries";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";

import { CaseGroup } from "@/components/case-group/case-group";
import { CasePeek } from "@/components/case-group/case-peek";

import { ChatPanel } from "./chat-panel";

// Fixie's chat renders markdown with a large library: loaded the first time it opens.
const loadFixie = () => import("@/components/fixie/fixie-chat");
const FixieChat = lazy(loadFixie);
// Fetched once the console is idle, so opening Fixie draws the chat at once.
if (typeof window !== "undefined") (window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 2000)))(() => void loadFixie());

/** While the chat's code loads: its header where the chat draws it, nothing that moves after. */
function FixieLoading() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className={cn("w-full px-10 max-md:px-4", HEAD_TOP, "shrink-0 pb-2")}>
        <div className={HEAD}>
          <h2 className="text-lg leading-snug font-bold tracking-[-0.015em]">Fixie</h2>
        </div>
      </header>
    </div>
  );
}

/**
 * The right panel: the chat with Fixie, one case, a guest only chatting, or a word on what opens here.
 * On Cases a case is its chat; beside any other page it is a peek at its progress. `onClose` gives the case a close button
 * where the page can fold the panel away (Board), which shows the technician's sharing line over its
 * lanes itself, so the case does not repeat it.
 */
export function RightPanel({ onClose }: { onClose?: () => void } = {}) {
  const panel = usePanel();
  const peek = isPeekPage(useLocation({ select: (l) => l.pathname }));
  if (panel.fixie)
    return (
      <Suspense fallback={<FixieLoading />}>
        <FixieChat />
      </Suspense>
    );
  if (panel.case && peek) return <CasePeek key={panel.case} caseId={panel.case} onClose={onClose} />;
  if (panel.case) return <CaseGroup key={panel.case} caseId={panel.case} onClose={onClose} sharing={!onClose} />;
  if (panel.chat) return <ChatPanel key={panel.chat} conversationId={panel.chat} />;
  return <TodayGlance />;
}

/** No case open: how the day stands, from the Cases list's own read, and where a case opens. */
function TodayGlance() {
  const { data } = useQuery(boardCasesQuery(useBoardQuery()));
  const open = data ? [...data.needsYou, ...(data.waitingForOthers ?? []), ...data.onTrack] : [];
  const stats: [string, number | string][] = [
    ["Open cases", data ? open.length : "…"],
    ["Need someone", data ? open.filter((c) => c.handler?.state === "needs_someone").length : "…"],
    ["Fixie is handling", data ? open.filter((c) => c.handler?.state === "fixie").length : "…"],
    ["Closed today", data ? data.closedToday.length : "…"],
  ];
  return (
    <div className="flex flex-1 flex-col justify-center px-10 pb-24">
      <div className="mx-auto flex w-full max-w-[520px] flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold tracking-[-0.01em]">Today at a glance</h2>
          <p className="text-muted-foreground">Pick a case on the left to see it here.</p>
        </div>
        <dl className="m-0 grid grid-cols-2 gap-3">
          {stats.map(([label, value]) => (
            <div key={label} className="flex flex-col gap-1 rounded-xl border border-border px-4 py-3">
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="m-0 text-2xl font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
