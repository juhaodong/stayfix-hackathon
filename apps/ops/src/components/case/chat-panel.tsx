import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { Room } from "@/components/messages/room";
import { useBoardQuery, usePanel } from "@/lib/panel";
import { boardCasesQuery, caseIdForConversation, conversationQuery } from "@/lib/queries";

import { PanelMessage } from "./case-panel";

/**
 * A guest who is only chatting with Fixie (late check-out, parking): the conversation, no tabs.
 * When it has become a case meanwhile, the case opens instead.
 */
export function ChatPanel({ conversationId }: { conversationId: string }) {
  const panel = usePanel();
  const { data: board } = useQuery(boardCasesQuery(useBoardQuery()));
  const { data: room, error } = useQuery(conversationQuery(conversationId));
  const { data: caseId } = useQuery({ queryKey: ["case-of", conversationId], queryFn: () => caseIdForConversation(conversationId) });
  const { openCase } = panel;
  useEffect(() => {
    if (caseId) openCase(caseId, { replace: true });
  }, [caseId, openCase]);

  // Only chatting, or a guest waiting in a conversation without a case (a card that needs you).
  const waiting = [...(board?.needsYou ?? []), ...(board?.waitingForOthers ?? [])].find((c) => c.conversationId === conversationId);
  const chat = board?.chatting.find((c) => c.conversationId === conversationId) ?? (waiting ? { guestName: waiting.guestName ?? "Guest", place: waiting.place } : undefined);
  if (!room && error) return <PanelMessage title="This conversation did not load" body={error.message} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="mx-auto w-full max-w-[800px] shrink-0 pt-6 pr-18 pb-1 pl-10">
        <h2 className="pt-2 text-lg leading-snug font-bold tracking-[-0.015em]">{chat?.guestName ?? "Guest"}</h2>
        {chat?.place && <p className="mt-2 text-base text-muted-foreground">{chat.place}</p>}
      </header>
      {room && (
        <Room
          conversationId={conversationId}
          guestName={chat?.guestName ?? "the guest"}
          members={room.members}
          assignee={room.assigneeId ? { id: room.assigneeId, name: room.assigneeName ?? "A colleague" } : null}
          aiAnswering={room.mode === "agent"}
          waiting={!!waiting}
          closed={false}
        />
      )}
    </div>
  );
}
