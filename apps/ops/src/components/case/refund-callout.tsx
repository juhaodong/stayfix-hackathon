import type { PanelCase, FixCallout } from "@stayfix/contracts";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { PrimaryButton, QuietButton, TextButton } from "@/components/shell/buttons";
import { useCaseCommand } from "@/components/ticket/commands";
import { updateCompose } from "@/lib/compose";
import { firstName } from "@/lib/format";
import { usePanel } from "@/lib/panel";
import { failure, useRequestDocument } from "@/lib/queries-docs";

/**
 * "Sofia asks for a refund". "Decide the refund" opens the refund paper in Documents (Fixie
 * writes the draft first, with its suggested amount, when there is none). "No refund" asks for one
 * sentence: the request stops waiting (an open draft is withdrawn), and the sentence goes in the box
 * to the guest, for the colleague to send themselves; nothing is sent by itself. "Not a refund
 * request" clears it and records who said so. Whoever decides has the money hand-over job.
 */
export function RefundCallout({
  c,
  d,
  primary,
  box,
}: {
  c: Extract<FixCallout, { kind: "refund_request" }>;
  d: PanelCase;
  primary: boolean;
  box: (children: ReactNode) => ReactNode;
}) {
  const panel = usePanel();
  const write = useRequestDocument();
  const cmd = useCaseCommand();
  const [saying, setSaying] = useState(false);
  const [text, setText] = useState("");
  const guest = firstName(c.guestName);
  const Main = primary ? PrimaryButton : QuietButton;
  const decide = () => {
    if (c.documentId) return panel.openDoc(c.documentId);
    write.mutate({ caseId: d.card.caseId, kind: "compensation" }, { onSuccess: (doc) => panel.openDoc(doc.id), onError: (e) => toast.error(failure(e)) });
  };
  if (saying)
    return box(
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const said = text.trim();
          if (!said) return;
          cmd.mutate(
            { kind: "refund_request", caseId: d.card.caseId, body: { decision: "no_refund", text: said } },
            {
              onSuccess: () => {
                updateCompose(d.conversationId, { text: said, editing: true, toTeam: false, draft: undefined });
                panel.setTab("chat");
              },
            },
          );
        }}
      >
        <label className="flex flex-col gap-2">
          <span className="text-base font-medium text-muted-foreground">One sentence for {guest}. You send it from the chat.</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={2}
            autoFocus
            className="w-full rounded-xl border border-foreground/20 bg-background px-3 py-2 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </label>
        <div className="flex flex-wrap gap-3">
          <PrimaryButton type="submit" disabled={!text.trim() || cmd.isPending}>
            Put it in the chat
          </PrimaryButton>
          <TextButton type="button" onClick={() => setSaying(false)}>
            Back
          </TextButton>
        </div>
      </form>,
    );
  return box(
    <div className="flex flex-wrap gap-3">
      <Main disabled={write.isPending} onClick={decide}>
        Decide the refund
      </Main>
      <QuietButton onClick={() => setSaying(true)}>No refund</QuietButton>
      {/* The guest did not ask for money ("I don't want a refund, I want it fixed"): clears it, sends and drafts nothing. */}
      <TextButton
        disabled={cmd.isPending}
        onClick={() => cmd.mutate({ kind: "refund_request", caseId: d.card.caseId, body: { decision: "not_a_request" } }, { onSuccess: () => toast.success("Not a refund request") })}
      >
        Not a refund request
      </TextButton>
    </div>,
  );
}
