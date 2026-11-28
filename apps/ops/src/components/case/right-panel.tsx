import { cn } from "@stayfix/ui/lib/utils";
import { lazy, Suspense } from "react";

import { HEAD, HEAD_TOP } from "@/components/shell/panel";

import { usePanel } from "@/lib/panel";

import { CaseGroup } from "@/components/case-group/case-group";

import { PanelMessage } from "./case-panel";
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
 * The same panel on every page that has one (Cases, Board); `onClose` gives the case a close button
 * where the page can fold the panel away (Board), which shows the technician's sharing line over its
 * lanes itself, so the case does not repeat it.
 */
export function RightPanel({ onClose }: { onClose?: () => void } = {}) {
  const panel = usePanel();
  if (panel.fixie)
    return (
      <Suspense fallback={<FixieLoading />}>
        <FixieChat />
      </Suspense>
    );
  if (panel.case) return <CaseGroup key={panel.case} caseId={panel.case} onClose={onClose} sharing={!onClose} />;
  if (panel.chat) return <ChatPanel key={panel.chat} conversationId={panel.chat} />;
  return <PanelMessage title="Pick a case" />;
}
