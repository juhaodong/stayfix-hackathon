import { lazy, Suspense } from "react";

import { usePanel } from "@/lib/panel";

import { CaseGroup } from "@/components/case-group/case-group";

import { PanelMessage } from "./case-panel";
import { ChatPanel } from "./chat-panel";

// Fixie's chat renders markdown with a large library: loaded the first time it opens.
const FixieChat = lazy(() => import("@/components/fixie/fixie-chat"));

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
      <Suspense fallback={<PanelMessage title="Fixie" />}>
        <FixieChat />
      </Suspense>
    );
  if (panel.case) return <CaseGroup key={panel.case} caseId={panel.case} onClose={onClose} sharing={!onClose} />;
  if (panel.chat) return <ChatPanel key={panel.chat} conversationId={panel.chat} />;
  return <PanelMessage title="Pick a case" />;
}
