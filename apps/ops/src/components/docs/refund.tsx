import { REFUND_TERMS, type Document, type DocumentSummary } from "@stayfix/contracts";
import { useState } from "react";

import { PrimaryButton, QuietButton, TextButton } from "@/components/shell/buttons";
import { formatCents, firstName } from "@/lib/format";
import { ApiError } from "@/lib/api";
import { holdMoney, RereadError, useMoneyHeld } from "@/lib/money-hold";
import { usePanel } from "@/lib/panel";
import { failure, useDecideDocument } from "@/lib/queries-docs";

import { Buttons } from "./ui";

/**
 * A refund's money moments. What goes out is shown before it goes; once sent it is held for 10
 * seconds by the console (lib/money-hold.ts: the line above the panels with its Undo, which leaving
 * this panel does not cut short). Above the limit for the booking, a person who is not a lead asks a
 * lead instead, with one sentence why; the lead reads that sentence, the facts the amount rests on and
 * the paper, then approves (sent as prepared) or declines with one sentence the asker reads. The api
 * decides who may; these only offer it.
 */

const euros = (cents: number) => formatCents(cents).replace(/\.00$/, "");
const leadName = (d: Pick<DocumentSummary, "decide" | "waitingFor">) =>
  d.waitingFor?.length ? d.waitingFor.map((l) => firstName(l.name)).join(" or ") : d.decide?.leads.length ? firstName(d.decide.leads[0]!) : "a lead";

/** Whether this amount goes to a lead first for this caller: the limit is for the booking (sent and waiting refunds count). */
export function goesToLead(d: Pick<DocumentSummary, "decide">, cents: number): boolean {
  return !!d.decide && !d.decide.lead && d.decide.limitCents !== null && cents + (d.decide.alreadyCents ?? 0) > d.decide.limitCents;
}

/**
 * "Send to Sofia" pressed: the amount, to whom and how it is paid (the manager's terms, the same
 * words as the paper), with the one filled button that sends it ("Send €180 to Sofia", or "Ask Jonas
 * to approve €180" with the sentence why). Then the console holds it.
 */
export function RefundPreview({ doc, cents, onBack, onProblem }: { doc: Document; cents: number; onBack: () => void; onProblem: (p: string | null) => void }) {
  const decide = useDecideDocument();
  const panel = usePanel();
  const held = useMoneyHeld(doc.id);
  const [reason, setReason] = useState("");
  const guest = doc.body.to.name;
  const first = firstName(guest);
  const toLead = goesToLead(doc, cents);
  const lead = leadName(doc);
  const amount = euros(cents);
  const already = doc.decide?.alreadyCents ?? 0;
  if (held) return null;
  const go = () => {
    onProblem(null);
    const why = reason.trim();
    holdMoney({
      key: doc.id,
      label: toLead ? `${lead} is asked to approve ${amount} for ${first}` : `${amount} goes to ${first}`,
      sendingLabel: toLead ? `Asking ${lead}…` : `Sending ${amount} to ${first}…`,
      failedLabel: toLead ? `${lead} was not asked` : `${amount} was not sent to ${first}`,
      // What the person chose here goes with it: when the stay's refunds changed meanwhile and the rule
      // now says otherwise, the api writes nothing and the line asks to read the paper again.
      run: () =>
        decide
          .mutateAsync({ id: doc.id, decision: "send", amountCents: cents, expect: toLead ? "ask_lead" : "send", ...(toLead ? { reason: why } : {}) })
          .catch((e: Error) => Promise.reject(e instanceof ApiError && e.status === 409 && e.body?.reread ? new RereadError(e.message) : new Error(failure(e)))),
      ...(doc.caseId ? { reread: () => panel.openCaseDoc(doc.caseId!, doc.id) } : {}),
    });
    onBack();
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <span className="text-lg font-bold tracking-[-0.01em]">
          {amount} to {guest}
        </span>
        <span className="text-muted-foreground">
          Paid to {REFUND_TERMS.paidTo(first)}, within {REFUND_TERMS.workingDays} working days.
        </span>
        {toLead && (
          <span className="text-muted-foreground">
            {already > 0 ? `${euros(already)} already went or waits for this stay. ` : ""}Above {euros(doc.decide!.limitCents!)} for a stay, {lead} approves it first. Nothing reaches {first} before that.
          </span>
        )}
      </div>
      {toLead && (
        <label className="flex flex-col gap-2">
          <span className="text-base font-medium text-muted-foreground">Why this amount, in one sentence. {lead} reads it.</span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            autoFocus
            className="w-full rounded-xl border border-foreground/20 bg-background px-3 py-2 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </label>
      )}
      <Buttons>
        <PrimaryButton disabled={decide.isPending || (toLead && !reason.trim())} onClick={go}>
          {toLead ? `Ask ${lead} to approve ${amount}` : `Send ${amount} to ${first}`}
        </PrimaryButton>
        <QuietButton onClick={onBack}>Change the amount</QuietButton>
      </Buttons>
    </div>
  );
}

/**
 * What the lead reads before deciding: who asks for how much (and what this stay already got), the
 * asker's sentence in quotation marks, the facts the amount rests on. The paper itself follows.
 */
export function LeadAsk({ doc }: { doc: DocumentSummary }) {
  return (
    <div className="flex flex-col gap-2 text-base">
      <span>{doc.line}</span>
      {doc.askReason && <span>“{doc.askReason}”</span>}
      {doc.askFacts && <span className="text-muted-foreground">{doc.askFacts}</span>}
    </div>
  );
}

/**
 * A refund that waits for a lead. The lead: "Approve €180" (held 10 seconds by the console, then sent
 * as prepared) or "Decline" with one sentence. Anyone else: who it waits for.
 */
export function LeadDecision({ doc, onProblem }: { doc: DocumentSummary; onProblem?: (p: string | null) => void }) {
  const decide = useDecideDocument();
  const held = useMoneyHeld(doc.id);
  const [declining, setDeclining] = useState(false);
  const [note, setNote] = useState("");
  const amount = euros(doc.amountCents ?? 0);
  const guest = doc.title.replace(/^Refund for\s+/, "");
  const asker = doc.askedBy && "name" in doc.askedBy ? firstName(doc.askedBy.name) : "The person who asked";
  const say = (p: string | null) => onProblem?.(p);
  if (!doc.decide?.you) return <p className="m-0 text-muted-foreground">Waiting for {leadName(doc)}.</p>;
  if (held) return null;
  if (declining)
    return (
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!note.trim()) return;
          say(null);
          decide.mutate({ id: doc.id, decisionId: doc.decisionId, decision: "decline", note: note.trim() }, { onError: (err) => say(failure(err)) });
        }}
      >
        <label className="flex flex-col gap-2">
          <span className="text-base font-medium text-muted-foreground">Why, in one sentence. {asker} reads it.</span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            autoFocus
            className="w-full rounded-xl border border-foreground/20 bg-background px-3 py-2 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </label>
        <Buttons>
          <PrimaryButton type="submit" disabled={!note.trim() || decide.isPending}>
            Decline {amount}
          </PrimaryButton>
          <TextButton type="button" onClick={() => setDeclining(false)}>
            Back
          </TextButton>
        </Buttons>
      </form>
    );
  return (
    <Buttons>
      <PrimaryButton
        disabled={decide.isPending}
        onClick={() => {
          say(null);
          holdMoney({
            key: doc.id,
            label: `${amount} goes to ${guest}`,
            sendingLabel: `Sending ${amount} to ${guest}…`,
            failedLabel: `${amount} was not sent to ${guest}`,
            run: () => decide.mutateAsync({ id: doc.id, decisionId: doc.decisionId, decision: "approve" }).catch((e: Error) => Promise.reject(new Error(failure(e)))),
          });
        }}
      >
        Approve {amount}
      </PrimaryButton>
      <QuietButton onClick={() => setDeclining(true)}>Decline</QuietButton>
    </Buttons>
  );
}
