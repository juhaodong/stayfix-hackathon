import type { PanelCase, FixCallout } from "@stayfix/contracts";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Status } from "@/components/shell/status";
import { parseEuro, suggestedCents } from "@/components/docs/words";
import { formatCents } from "@/lib/format";
import { documentQuery, useDecideDocument } from "@/lib/queries-docs";
import { ApiError } from "@/lib/api";
import { holdMoney, RereadError, useMoneyHeld } from "@/lib/money-hold";
import { LeadDecision } from "@/components/docs/refund";

import { PrimaryButton, QuietButton, TextButton } from "@/components/shell/buttons";
import { useCaseCommand } from "@/components/ticket/commands";
import { updateCompose } from "@/lib/compose";
import { firstName } from "@/lib/format";
import { usePanel } from "@/lib/panel";
import { failure, useRequestDocument } from "@/lib/queries-docs";

/**
 * "Sofia asks for a refund": the decision card, approved where it stands. With Fixie's draft it says
 * "Refund €90 to Sofia", why, and whether that is within the viewer's limit: "Approve €90" sends it,
 * "Change amount" sets another; above the limit it goes to a lead from the paper. Without a draft,
 * "Suggest an amount" has Fixie write one. "No refund" asks for one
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
    <div className="flex flex-col gap-4">
      {c.documentId ? <RefundDecision documentId={c.documentId} guest={guest} primary={primary} onPaper={decide} /> : null}
      <div className="flex flex-wrap gap-3">
      {!c.documentId && (
        <Main disabled={write.isPending} onClick={() => write.mutate({ caseId: d.card.caseId, kind: "compensation" }, { onError: (e) => toast.error(failure(e)) })}>
          Suggest an amount
        </Main>
      )}
      <QuietButton onClick={() => setSaying(true)}>No refund</QuietButton>
      {/* The guest did not ask for money ("I don't want a refund, I want it fixed"): clears it, sends and drafts nothing. */}
      <TextButton
        disabled={cmd.isPending}
        onClick={() => cmd.mutate({ kind: "refund_request", caseId: d.card.caseId, body: { decision: "not_a_request" } }, { onSuccess: () => toast.success("Not a refund request") })}
      >
        Not a refund request
      </TextButton>
      </div>
    </div>,
  );
}

function RefundDecision({ documentId, guest, primary, onPaper }: { documentId: string; guest: string; primary: boolean; onPaper: () => void }) {
  const { data: doc } = useQuery(documentQuery(documentId));
  const send = useDecideDocument();
  const held = useMoneyHeld(documentId);
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState("");
  if (!doc) return <p className="text-base text-muted-foreground">Reading Fixie's suggestion…</p>;
  if (doc.status === "waiting_lead")
    return doc.decide?.you ? (
      <div className="flex flex-col gap-3">
        {doc.askReason && <p className="text-base">“{doc.askReason}”</p>}
        {doc.askFacts && <p className="text-sm text-muted-foreground">{doc.askFacts}</p>}
        <LeadDecision doc={doc} />
      </div>
    ) : (
      <p className="text-base">Waiting for {doc.waitingFor?.map((l) => firstName(l.name)).join(" or ") || "a lead"} to approve {doc.amountCents ? formatCents(doc.amountCents) : "the refund"}.</p>
    );
  const suggested = suggestedCents(doc.line);
  const cents = editing ? parseEuro(typed) : (doc.amountCents ?? suggested);
  const limit = doc.decide?.limitCents ?? null;
  const total = (doc.decide?.alreadyCents ?? 0) + (cents ?? 0);
  const within = !!doc.decide?.lead || limit === null || total <= limit;
  const ok = cents !== null && cents >= 100 && cents <= 100_000;
  const Main = primary ? PrimaryButton : QuietButton;
  const approve = () => {
    const amount = formatCents(cents!);
    holdMoney({
      key: doc.id,
      label: `${amount} goes to ${guest}`,
      sendingLabel: `Sending ${amount} to ${guest}…`,
      failedLabel: `${amount} was not sent to ${guest}`,
      run: () =>
        send
          .mutateAsync({ id: doc.id, decision: "send", amountCents: cents!, expect: "send" })
          .catch((e: Error) => Promise.reject(e instanceof ApiError && e.status === 409 && e.body?.reread ? new RereadError(e.message) : new Error(failure(e)))),
      reread: onPaper,
    });
  };
  if (held) return <p className="text-base text-muted-foreground">The refund is held for a moment: undo it in the line above.</p>;
  return (
    <div className="flex flex-col gap-3">
      <p className="flex flex-wrap items-center gap-2 text-base">
        <span className="font-semibold">{cents ? `Refund ${formatCents(cents)} to ${guest}` : `A refund to ${guest}`}</span>
        <Status tone="attention" size="compact">
          Needs your OK
        </Status>
      </p>
      {cents !== null && limit !== null && <p className="text-sm text-muted-foreground">{doc.decide?.lead ? "You lead this team: any amount." : within ? `Within your ${formatCents(limit)} limit.` : `Above your ${formatCents(limit)} limit: a lead decides.`}</p>}
      {editing && (
        <input autoFocus inputMode="decimal" aria-label="Amount in euro" placeholder="Amount in €" value={typed} onChange={(e) => setTyped(e.target.value)} className="h-9 w-40 rounded-xl border border-input bg-background px-3 text-base" />
      )}
      <div className="flex flex-wrap gap-3">
        {within ? (
          <Main disabled={!ok || send.isPending} onClick={approve}>
            {ok ? `Approve ${formatCents(cents!)}` : "Approve"}
          </Main>
        ) : (
          <Main onClick={onPaper}>Ask a lead</Main>
        )}
        <QuietButton onClick={() => (setEditing((x) => !x), setTyped(cents ? String(cents / 100) : ""))}>{editing ? "Use Fixie's amount" : "Change amount"}</QuietButton>
      </div>
    </div>
  );
}
