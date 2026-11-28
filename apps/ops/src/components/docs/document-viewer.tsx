import { cn } from "@stayfix/ui/lib/utils";
import type { DecideDocument, Document, DocumentBody } from "@stayfix/contracts";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";

import { firstName, formatCents } from "@/lib/format";
import { documentQuery, failure, useDecideDocument, useRequestDocument } from "@/lib/queries-docs";

import { ScaledPaper, usePrintPaper } from "./document-paper";
import { PrimaryButton, QuietButton, TextButton } from "@/components/shell/buttons";
import { BackLink, Blank, Buttons, LoadingRows } from "./ui";
import { canDismiss, canSend, clearRewritten, markRewritten, recordChanged, sendLabel, useRewritten } from "./decide";
import { useMoneyHeld } from "@/lib/money-hold";
import { LeadDecision, RefundPreview, goesToLead } from "./refund";
import { parseEuro, remindLabel, suggestedCents } from "./words";

/**
 * One document opened: what it is, what can be done with it, and the paper itself. Opening it
 * moves focus to its title; Escape goes back, but only from the viewer that has focus (with both
 * panels open, the other one stays). `onOpenDoc` opens another document (after "Write it again").
 */
export function DocumentViewer({
  docId,
  backLabel = "All documents",
  onBack,
  onOpenDoc,
}: {
  docId: string;
  backLabel?: string;
  onBack: () => void;
  onOpenDoc?: (docId: string) => void;
}) {
  const { data: doc, error, isPending, refetch } = useQuery(documentQuery(docId));
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // Only the viewer focus is in; a menu or dialog that is open handles its own Escape first.
      if (!root.current?.contains(document.activeElement)) return;
      if (document.querySelector("[role=dialog], [role=listbox], [role=menu]")) return;
      onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);

  // Focus moves into the viewer when it opens (before the document has loaded, onto the back link).
  useEffect(() => {
    const r = root.current;
    (r?.querySelector<HTMLElement>("[data-viewer-title]") ?? r?.querySelector<HTMLElement>("button"))?.focus();
  }, [docId, !!doc]);

  return (
    <div ref={root} className="flex flex-col gap-6">
      <BackLink className="-mt-3 -mb-2" onClick={onBack}>
        {backLabel}
      </BackLink>
      {isPending ? (
        <LoadingRows label="Loading the document" card={false} />
      ) : error ? (
        <Blank title="This document did not open" action={<TextButton onClick={() => void refetch()}>Try again</TextButton>}>
          {error.message}
        </Blank>
      ) : (
        <Opened doc={doc} onOpenDoc={onOpenDoc} />
      )}
    </div>
  );
}

/**
 * The refund draft's paper with the amount typed in its place. The draft says "[Set by a person
 * before it is sent]" as the value of its amount row (`compensation` in packages/documents); only
 * that placeholder is replaced, by the amount as the paper writes money ("€60.00"). A paper without
 * it is shown as it is.
 */
const AMOUNT_PLACEHOLDER = /^\[Set by a person/;
function withRefundAmount(body: DocumentBody, cents: number): DocumentBody {
  let found = false;
  const sections = body.sections.map((s) => {
    if (s.kind !== "facts" || !s.rows.some((r) => AMOUNT_PLACEHOLDER.test(r.value))) return s;
    found = true;
    return { ...s, rows: s.rows.map((r) => (AMOUNT_PLACEHOLDER.test(r.value) ? { ...r, value: formatCents(cents) } : r)) };
  });
  return found ? { ...body, sections } : body;
}

/** The api's bounds for a refund: €1 to €1,000, in cents. */
const REFUND = { min: 100, max: 100_000 };

function Opened({ doc, onOpenDoc }: { doc: Document; onOpenDoc?: (docId: string) => void }) {
  const decide = useDecideDocument();
  const again = useRequestDocument();
  const busy = decide.isPending || again.isPending;
  // A compensation is sent from its draft with an amount: Fixie's suggestion when its line gives
  // one, else the refund its paper proposes (the money section's last row).
  // A refund is sent from its draft with the amount a person sets; prefilled only when Fixie's
  // line suggests one.
  const askAmount = doc.kind === "compensation" && canSend(doc);
  const sendable = canSend(doc);
  const [amount, setAmount] = useState(() => {
    const c = suggestedCents(doc.line);
    return c ? (c / 100).toFixed(2).replace(/\.00$/, "") : "";
  });
  const amountCents = askAmount ? parseEuro(amount) : null;
  const amountOk = amountCents !== null && amountCents >= REFUND.min && amountCents <= REFUND.max;
  // One condition for the hint's colour, its words and aria-invalid: an amount is there and does not
  // hold (typed or filled in). An empty field only says what to do.
  const wrongAmount = amount.trim() !== "" && !amountOk;
  // Far above Fixie's suggestion (more than three times): said once, as a fact; Send stays.
  const suggested = askAmount ? suggestedCents(doc.line) : null;
  const farAbove = amountOk && suggested !== null && amountCents! > 3 * suggested;
  // The preview shows the amount being typed in the draft's amount row; without a valid one, the
  // draft's placeholder. The paper that is sent is written again by the api (with the night and the
  // percentage), so this is a preview of the amount, not of the final paper.
  const body = useMemo(() => (askAmount && amountOk ? withRefundAmount(doc.body, amountCents!) : doc.body), [askAmount, amountOk, amountCents, doc.body]);
  // One body for the preview and the print: "Download" prints what is on screen.
  const { print, copy } = usePrintPaper(body);
  // Who withdrew a dismissed document: a person can have it written again; Fixie's own withdrawal comes back by itself.
  const dismissedByPerson = doc.status === "dismissed" && doc.decidedBy?.type === "staff";
  const rewritten = useRewritten(doc.id);
  // What the api refused, kept readable under the buttons (a toast would be gone).
  const [problem, setProblem] = useState<string | null>(null);
  // A refund is shown before it goes (amount, to whom, how it is paid), then held with an Undo.
  const [preview, setPreview] = useState(false);
  // Held by the console (the line above the panels): nothing to press here meanwhile.
  const held = useMoneyHeld(doc.id);
  const act = (decision: DecideDocument["decision"]) => {
    setProblem(null);
    decide.mutate(
      { id: doc.id, decision, ...(askAmount && decision === "send" && amountOk ? { amountCents: amountCents! } : {}) },
      {
        onSuccess: () => clearRewritten(doc.id),
        onError: (e) => {
          // The record changed: the api wrote the paper again and sent nothing. The refetch shows the
          // new paper; the person reads it and sends again.
          if (recordChanged(e)) markRewritten(doc.id);
          else setProblem(failure(e));
        },
      },
    );
  };
  const writeAgain = (caseId: string) => {
    setProblem(null);
    again.mutate({ caseId, kind: doc.kind }, { onSuccess: (d) => onOpenDoc?.(d.id), onError: (e) => setProblem(failure(e)) });
  };

  return (
    <>
      <div className="flex flex-col gap-2">
        <h3 data-viewer-title tabIndex={-1} className="m-0 rounded-sm text-lg font-bold tracking-[-0.01em] outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          {doc.title}
        </h3>
        <p className="m-0 text-base text-muted-foreground">{doc.line}</p>
      </div>
      {rewritten && sendable && (
        <p role="status" className="m-0 text-base font-medium text-primary">
          The record changed since this was written, so Fixie wrote it again and nothing was sent. Read it once more, then send.
        </p>
      )}
      {doc.status === "waiting_lead" && (doc.askReason || doc.askFacts) && (
        <div className="flex flex-col gap-2 text-base">
          {doc.askReason && <span>“{doc.askReason}”</span>}
          {doc.askFacts && <span className="text-muted-foreground">{doc.askFacts}</span>}
        </div>
      )}
      {/* In the preview the amount is said as text, not asked again. */}
      {askAmount && !(preview && amountOk) && (
        <label className="flex flex-col gap-2">
          <span className="text-base font-medium text-muted-foreground">Refund, in euro</span>
          <span
            className={cn(
              "flex h-11 w-40 items-center gap-1 rounded-xl border bg-background px-3 focus-within:outline-solid focus-within:outline-2",
              wrongAmount ? "border-destructive focus-within:outline-destructive" : "border-foreground/20 focus-within:outline-primary",
            )}
          >
            <span className="text-muted-foreground">€</span>
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              aria-invalid={wrongAmount}
              aria-describedby={amountOk ? undefined : `refund-hint-${doc.id}`}
              className="w-full min-w-0 bg-transparent text-base outline-none"
            />
          </span>
          {/* The bounds, a fact: always there, so the Send button below keeps its place while the amount
              is typed. Wrong: the field's border and the words turn red, and words say what is
              wrong (not a number, or outside the bounds), so it is not told by colour alone. */}
          <span id={`refund-hint-${doc.id}`} className={wrongAmount ? "text-base text-destructive" : "text-base text-muted-foreground"}>
            {wrongAmount && amountCents === null ? "Enter a number between €1 and €1,000." : wrongAmount ? "A refund is between €1 and €1,000." : "Between €1 and €1,000."}
          </span>
          {farAbove && (
            <span className="text-base text-muted-foreground">
              Fixie suggested {formatCents(suggested!)}. This is {formatCents(amountCents!)}.
            </span>
          )}
        </label>
      )}
      {doc.status === "waiting_lead" && <LeadDecision doc={doc} onProblem={setProblem} />}
      {held ? null : askAmount && preview && amountOk ? (
        <RefundPreview doc={doc} cents={amountCents!} onBack={() => setPreview(false)} onProblem={setProblem} />
      ) : (
      <Buttons>
        {sendable && (
          <>
            {/* Disabled without a valid amount; the hint above says why (aria-describedby). */}
            <PrimaryButton
              disabled={busy || (askAmount && !amountOk)}
              aria-describedby={askAmount && !amountOk ? `refund-hint-${doc.id}` : undefined}
              onClick={() => (askAmount ? setPreview(true) : act("send"))}
            >
              {askAmount && amountOk && goesToLead(doc, amountCents!) ? `Ask ${firstName(doc.decide!.leads[0] ?? "a lead")} to approve` : sendLabel(doc, doc.body.to.name)}
            </PrimaryButton>
          </>
        )}
        {canDismiss(doc) && (
          <QuietButton disabled={busy} onClick={() => act("dismiss")}>
            Not needed
          </QuietButton>
        )}
        {doc.status === "waiting_signature" && (
          <PrimaryButton disabled={busy} onClick={() => act("remind")}>
            {remindLabel(doc.audience)}
          </PrimaryButton>
        )}
        {/* A person's "Not needed" can be undone: Fixie writes it again. */}
        {dismissedByPerson && doc.caseId && (
          <QuietButton disabled={busy} onClick={() => writeAgain(doc.caseId!)}>
            Write it again
          </QuietButton>
        )}
        {/* Secondary: shows while the viewer (its panel's content) is hovered or has focus. */}
        {doc.status !== "dismissed" && (
          <QuietButton className="intent-control" onClick={print}>
            Download
          </QuietButton>
        )}
      </Buttons>
      )}
      {problem && (
        <p role="alert" className="m-0 text-base text-destructive">
          {problem}
        </p>
      )}
      {doc.status === "dismissed" && !dismissedByPerson && (
        <p className="m-0 text-muted-foreground">Fixie withdrew this document.</p>
      )}
      <ScaledPaper body={body} />
      {copy}
    </>
  );
}
