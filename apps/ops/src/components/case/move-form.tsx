import type { RelocationOption } from "@stayfix/contracts";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@stayfix/ui/core/components/ui/dialog";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { PrimaryButton, QuietButton } from "@/components/shell/buttons";
import { useCaseCommand } from "@/components/ticket/commands";
import { reasonSentence, refused } from "@/lib/api";
import { updateCompose } from "@/lib/compose";
import { firstName } from "@/lib/format";
import { holdMoney } from "@/lib/money-hold";
import { moveQuestionFor, rememberMoveQuestion, wasAskedAboutMove } from "@/lib/move-question";
import { usePanel } from "@/lib/panel";
import { messagesQuery, relocationQuery } from "@/lib/queries";

/**
 * "Move the guest": pick an apartment; the dialog says where to and that the booking
 * keeps its dates and price; "Move <guest> now" closes it and the console holds the move 10 seconds
 * with an Undo (lib/money-hold.ts) before the guest is moved. "Ask <guest> first" is the quiet action
 * while the guest was not asked about that apartment: it puts the question in the box to the guest.
 */
export function MoveForm({ caseId, guestName, conversationId, onDone }: { caseId: string; guestName: string; conversationId?: string; onDone: () => void }) {
  const { data, error } = useQuery(relocationQuery(caseId));
  const { data: messages } = useQuery({ ...messagesQuery(conversationId ?? ""), enabled: !!conversationId });
  const [pick, setPick] = useState<RelocationOption | null>(null);
  const cmd = useCaseCommand();
  const panel = usePanel();
  const guest = firstName(guestName);
  const asked = !!pick && !!conversationId && wasAskedAboutMove(messages, conversationId, pick.code, pick, new Date(0).toISOString());
  const move = () => {
    if (!pick) return;
    const p = pick;
    // Held by the console (the line above the panels): closing this dialog sends nothing early.
    holdMoney({
      key: `move:${caseId}`,
      label: `${guest} moves to ${p.code}`,
      sendingLabel: `Moving ${guest} to ${p.code}…`,
      failedLabel: `${guest} was not moved to ${p.code}`,
      run: () => cmd.mutateAsync({ kind: "relocate", caseId, body: { unitId: p.unitId } }).then(() => toast.success(`${guest} moves to ${p.code}. The new address is in the chat.`)),
    });
    onDone();
  };
  const ask = async () => {
    if (!pick || !conversationId) return;
    const text = await moveQuestionFor(conversationId, pick.code, guest);
    rememberMoveQuestion(conversationId, pick.code, text);
    updateCompose(conversationId, { text, editing: true, toTeam: false, draft: undefined });
    onDone();
    panel.setTab("chat");
  };
  const line = error
    ? // Ours or the server down is a sentence for itself, never inside another; a refusal says what.
      refused(error)
      ? `Free apartments did not load: ${reasonSentence(error.message)}`
      : error.message
    : !data
      ? "Looking for free apartments…"
      : data.length
        ? `${guest}’s booking keeps its dates and price. ${guest} gets the new address and door code in the chat.`
        : `No free apartment in this city fits ${guest}’s party for the rest of the stay.`;
  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        move();
      }}
    >
      <DialogHeader className="gap-2">
        <DialogTitle className="text-lg font-bold">Move {guest}</DialogTitle>
        <DialogDescription className="text-base text-muted-foreground">{line}</DialogDescription>
      </DialogHeader>
      {data && data.length > 0 && (
        <div className="flex flex-col gap-2">
          {data.slice(0, 3).map((o) => (
            <label key={o.unitId} className="flex cursor-pointer items-center gap-4 py-2">
              <input type="radio" name="unit" checked={pick?.unitId === o.unitId} onChange={() => setPick(o)} className="size-4 accent-primary" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium">{o.code}</span>
                <span className="text-base text-muted-foreground">
                  {o.address}. {o.sameBuilding ? "Same building. " : ""}
                  {o.bedrooms} bedrooms, up to {o.maxGuests} guests.{o.openIssues > 0 ? ` ${o.openIssues} open ${o.openIssues === 1 ? "job" : "jobs"} there.` : ""}
                </span>
              </span>
            </label>
          ))}
        </div>
      )}
      <DialogFooter>
          {pick && conversationId && !asked && (
            <QuietButton type="button" onClick={() => void ask()}>
              Ask {guest} first
            </QuietButton>
          )}
          <PrimaryButton type="submit" disabled={!pick || cmd.isPending}>
            {pick ? `Move ${guest} now` : "Pick an apartment"}
          </PrimaryButton>
      </DialogFooter>
    </form>
  );
}
