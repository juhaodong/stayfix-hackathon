import type { Decision, FixCallout, PanelCase } from "@stayfix/contracts";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Status } from "@/components/shell/status";
import { PrimaryButton, QuietButton, TextButton } from "@/components/shell/buttons";
import { useCaseCommand } from "@/components/ticket/commands";
import { ApiError, ME } from "@/lib/api";
import { updateCompose } from "@/lib/compose";
import { firstName, formatCents } from "@/lib/format";
import { holdMoney, RereadError, useMoneyHeld } from "@/lib/money-hold";
import { usePanel } from "@/lib/panel";
import { failure, useDecideRefund, useProposeRefund, useWithdrawRefund } from "@/lib/queries-docs";

/** "45", "45.50", "€45,50" → cents; null when it is not an amount. */
export function parseEuro(text: string): number | null {
  const t = text.trim().replace(/^€\s?/, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return cents > 0 ? cents : null;
}

/**
 * "Sofia asks for a refund": the decision card. Without a refund yet, the colleague proposes an
 * amount and why; a refund that waits for them is approved where it stands (held a moment, with
 * undo) or declined with a sentence. "No refund" asks for one sentence that goes in the box to the
 * guest, for the colleague to send themselves; "Not a refund request" clears it and records who said
 * so. Whoever decides has the money hand-over job.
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
  const cmd = useCaseCommand();
  const [saying, setSaying] = useState(false);
  const [text, setText] = useState("");
  const guest = firstName(c.guestName);
  const open = d.refunds.find((r) => r.id === c.decisionId && r.status === "open");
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
      {open ? <RefundDecision refund={open} guest={guest} primary={primary} /> : <ProposeRefund caseId={d.card.caseId} guest={guest} primary={primary} />}
      <div className="flex flex-wrap gap-3">
        <QuietButton onClick={() => setSaying(true)}>No refund</QuietButton>
        {/* The guest did not ask for money ("I don't want a refund, I want it fixed"): clears it, sends nothing. */}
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

export function ProposeRefund({ caseId, guest, primary }: { caseId: string; guest: string; primary: boolean }) {
  const propose = useProposeRefund();
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const cents = parseEuro(amount);
  const ok = cents !== null && cents >= 100 && cents <= 100_000 && !!reason.trim();
  const Main = primary ? PrimaryButton : QuietButton;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ok) return;
        propose.mutate({ caseId, amountCents: cents!, reason: reason.trim() }, { onError: (err) => toast.error(failure(err)) });
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-sm text-muted-foreground">Refund to {guest}</span>
          <input inputMode="decimal" aria-label="Amount in euro" placeholder="Amount in €" value={amount} onChange={(e) => setAmount(e.target.value)} className="h-9 w-40 rounded-xl border border-input bg-background px-3 text-base" />
        </label>
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm text-muted-foreground">Why, in one sentence</span>
          <input aria-label="Why" value={reason} onChange={(e) => setReason(e.target.value)} className="h-9 w-full rounded-xl border border-input bg-background px-3 text-base" />
        </label>
      </div>
      <div>
        <Main type="submit" disabled={!ok || propose.isPending}>
          {cents ? `Propose ${formatCents(cents)}` : "Propose a refund"}
        </Main>
      </div>
    </form>
  );
}

/** An open refund decision: approve, approve another amount, decline, or take it back. */
export function RefundDecision({ refund, guest, primary }: { refund: Decision; guest: string; primary: boolean }) {
  const decide = useDecideRefund();
  const withdraw = useWithdrawRefund();
  const held = useMoneyHeld(refund.id);
  const [mode, setMode] = useState<"buttons" | "declining" | "other">("buttons");
  const [note, setNote] = useState("");
  const [other, setOther] = useState("");
  const amount = formatCents(refund.amountCents);
  const v = refund.decide;
  const mine = v ? v.you : refund.decider !== "lead" || refund.waitingFor.some((l) => l.id === ME.id);
  const already = v?.alreadyCents ?? refund.alreadyCents ?? 0;
  // What this viewer may give for this stay on top of what it has already; null: no limit (a lead).
  const room = v && !v.lead && v.limitCents !== null ? Math.max(0, v.limitCents - already) : null;
  const otherCents = parseEuro(other);
  const otherOk = otherCents !== null && otherCents >= 100 && otherCents <= 100_000 && otherCents !== refund.amountCents && (room === null || otherCents <= room);
  const Main = primary ? PrimaryButton : QuietButton;
  const approve = (cents: number) => {
    const words = formatCents(cents);
    holdMoney({
      key: refund.id,
      label: `${words} goes to ${guest}`,
      sendingLabel: `Approving ${words} for ${guest}…`,
      failedLabel: `${words} was not approved for ${guest}`,
      run: () =>
        decide
          .mutateAsync({ id: refund.id, outcome: "approve", ...(cents !== refund.amountCents ? { amountCents: cents } : {}) })
          .catch((e: Error) => Promise.reject(e instanceof ApiError && e.status === 409 ? new RereadError(e.message) : new Error(failure(e)))),
    });
  };
  if (held) return <p className="text-base text-muted-foreground">The refund is held for a moment: undo it in the line above.</p>;
  const a = refund.askedBy;
  const asker = a.type === "staff" ? (a.staffId === ME.id ? "you" : firstName(a.name)) : a.type === "agent" ? "Fixie" : null;
  const mayTakeBack = mine || (a.type === "staff" && a.staffId === ME.id);
  const waitsFor = refund.waitingFor.map((l) => firstName(l.name)).join(" or ") || (refund.decider === "lead" ? "a lead" : "a colleague");
  const alreadyInFacts = refund.facts !== null && refund.alreadyCents === already;
  return (
    <div className="flex flex-col gap-3">
      <p className="flex flex-wrap items-center gap-2 text-base">
        <span className="font-semibold">{refund.title}</span>
        <Status tone={mine ? "attention" : "open"} size="compact">
          {mine ? "Needs your OK" : `Waits for ${waitsFor}`}
        </Status>
      </p>
      {(refund.reason || refund.facts) && (
        <p className="text-sm text-muted-foreground">
          {[refund.reason, refund.facts].filter(Boolean).join(" ")}
        </p>
      )}
      {(asker || (already > 0 && !alreadyInFacts) || (!mine && refund.decider === "lead")) && (
        <p className="text-sm text-muted-foreground">
          {asker && <span className="text-foreground">Proposed by {asker}.</span>}
          {already && !alreadyInFacts ? ` ${formatCents(already)} already given or waiting for this stay.` : ""}
          {!mine && refund.decider === "lead" && v?.limitCents != null ? ` Above the ${formatCents(v.limitCents)} limit: a lead decides.` : ""}
        </p>
      )}
      {mode === "declining" ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!note.trim()) return;
            decide.mutate({ id: refund.id, outcome: "decline", note: note.trim() }, { onError: (err) => toast.error(failure(err)) });
          }}
        >
          <input autoFocus aria-label="Why not" placeholder="Why not, in one sentence" value={note} onChange={(e) => setNote(e.target.value)} className="h-9 w-full rounded-xl border border-input bg-background px-3 text-base" />
          <div className="flex flex-wrap gap-3">
            <PrimaryButton type="submit" disabled={!note.trim() || decide.isPending}>
              Decline
            </PrimaryButton>
            <TextButton type="button" onClick={() => setMode("buttons")}>
              Back
            </TextButton>
          </div>
        </form>
      ) : mode === "other" ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (otherOk) approve(otherCents!);
          }}
        >
          <label className="flex flex-col gap-1">
            <span className="text-sm text-muted-foreground">{room === null ? "Another amount" : `Another amount, up to ${formatCents(room)}`}</span>
            <input autoFocus inputMode="decimal" aria-label="Another amount in euro" placeholder="Amount in €" value={other} onChange={(e) => setOther(e.target.value)} className="h-9 w-40 rounded-xl border border-input bg-background px-3 text-base" />
          </label>
          <div className="flex flex-wrap gap-3">
            <PrimaryButton type="submit" disabled={!otherOk || decide.isPending}>
              {otherOk ? `Approve ${formatCents(otherCents!)}` : "Approve"}
            </PrimaryButton>
            <TextButton type="button" onClick={() => setMode("buttons")}>
              Back
            </TextButton>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-3">
          {mine && (
            <Main disabled={decide.isPending} onClick={() => approve(refund.amountCents)}>
              Approve {amount}
            </Main>
          )}
          {mine && <QuietButton onClick={() => setMode("other")}>Other amount</QuietButton>}
          {mine && <QuietButton onClick={() => setMode("declining")}>Decline</QuietButton>}
          {mayTakeBack && (
            <TextButton disabled={withdraw.isPending} onClick={() => withdraw.mutate(refund.id, { onError: (err) => toast.error(failure(err)) })}>
              Take it back
            </TextButton>
          )}
        </div>
      )}
    </div>
  );
}
