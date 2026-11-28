import type { DecideDocument, Document, DocumentSummary } from "@stayfix/contracts";
import { useQuery } from "@tanstack/react-query";

import { toast } from "sonner";

import { documentQuery, failure, useDecideDocument } from "@/lib/queries-docs";

import { PrimaryButton, QuietButton } from "@/components/shell/buttons";
import { Buttons, FocalCard } from "./ui";

import { markRewritten, recordChanged, sendLabel } from "./decide";
import { ScaledPaper } from "./document-paper";
import { LeadAsk, LeadDecision } from "./refund";
import { useCaseCommand } from "@/components/ticket/commands";
import { remindLabel } from "./words";

/**
 * The one focal item at the top of a case's documents (no card): the document that waits for the
 * viewer's OK, or for the other side's signature. "Open the document" stays visible: it is the
 * only way to this paper (it is not in the list below). A short paper for the guest is shown inline and sent from
 * here; anything else is read in the viewer first.
 */
/**
 * `onOpen` says what opened the viewer, so focus can come back to it: the quiet "Open the document"
 * button, or the card itself (when its primary button opened it). Never the primary button.
 */
export function DocFocal({ doc, onOpen }: { doc: DocumentSummary; onOpen: (from: "open" | "card") => void }) {
  const decide = useDecideDocument();
  // A short paper for the guest is sent from the card; a compensation needs its amount, in the viewer.
  const forGuest = doc.audience === "guest" && doc.status === "needs_ok" && doc.kind !== "compensation";
  const { data: full } = useQuery({ ...documentQuery(doc.id), enabled: forGuest });
  const busy = decide.isPending;
  // On failure the card stays as it was and says what went wrong.
  const act = (decision: DecideDocument["decision"]) =>
    decide.mutate(
      { id: doc.id, decision },
      {
        onError: (e) => {
          // Written again because the record changed: nothing was sent; the viewer shows the new paper and says so.
          if (recordChanged(e)) {
            markRewritten(doc.id);
            onOpen("open");
          } else toast.error(failure(e));
        },
      },
    );

  // A refund above the limit, waiting for this lead: who asks for how much and why, the facts,
  // approve (held 10 seconds by the console) or decline with a note; the paper as it will go out under it.
  if (doc.status === "waiting_lead") return <LeadFocal doc={doc} />;
  // A sent refund that is this person's to put right: the letter did not reach the guest, or the job to pay was cancelled.
  if (doc.kind === "compensation" && doc.status === "sent") return <RefundAfterSend doc={doc} />;

  if (doc.status === "waiting_signature")
    return (
      <FocalCard title={doc.title} body={doc.line}>
        <Buttons>
          <PrimaryButton disabled={busy} onClick={() => act("remind")}>
            {remindLabel(doc.audience)}
          </PrimaryButton>
          <QuietButton data-return="open" onClick={() => onOpen("open")}>
            Open the document
          </QuietButton>
        </Buttons>
      </FocalCard>
    );

  return (
    <FocalCard title={doc.title} body={doc.line}>
      {forGuest && full && <PaperGist doc={full} />}
      <Buttons>
        {forGuest ? (
          <>
            {/* Sending does not need the body; the name shows once it has loaded. */}
            <PrimaryButton disabled={busy} onClick={() => act("send")}>
              {sendLabel(doc, full?.body.to.name ?? null)}
            </PrimaryButton>
            <QuietButton data-return="open" onClick={() => onOpen("open")}>
              Open the document
            </QuietButton>
          </>
        ) : (
          <>
            <PrimaryButton onClick={() => onOpen("card")}>
              Read and send
            </PrimaryButton>
            <QuietButton disabled={busy} onClick={() => act("dismiss")}>
              Not needed
            </QuietButton>
          </>
        )}
      </Buttons>
    </FocalCard>
  );
}

/** The paper in four lines: its title, what it says, the facts, who issues it. */
function PaperGist({ doc }: { doc: Document }) {
  const b = doc.body;
  const said = b.sections.flatMap((s) => (s.kind === "text" ? s.paragraphs : [])).slice(0, 1);
  const facts = b.sections.flatMap((s) => (s.kind === "facts" ? s.rows : [])).slice(0, 4);
  return (
    <div className="flex flex-col gap-2 text-base text-muted-foreground">
      <span className="font-medium text-foreground">{b.title}</span>
      {said.map((p) => (
        <span key={p}>{p}</span>
      ))}
      {facts.length > 0 && <span>{facts.map((f) => `${f.label} ${f.value}`).join(" · ")}</span>}
      <span>
        {b.issuer}, {b.dateLine}
      </span>
    </div>
  );
}

/** The lead's card: the ask with its reason and facts, the decision, and the paper itself under it. */
function LeadFocal({ doc }: { doc: DocumentSummary }) {
  const { data: full } = useQuery(documentQuery(doc.id));
  return (
    <div className="flex flex-col gap-6">
      <FocalCard title={doc.title} body={<LeadAsk doc={doc} />}>
        <LeadDecision doc={doc} onProblem={(p) => p && toast.error(p)} />
      </FocalCard>
      {full && <ScaledPaper body={full.body} />}
    </div>
  );
}

/** "Mei did not get the refund letter." [Send it to Mei again] · "The job to pay Mei's €30 was cancelled by Tom." [Reopen the job] */
function RefundAfterSend({ doc }: { doc: DocumentSummary }) {
  const decide = useDecideDocument();
  const cmd = useCaseCommand();
  const guest = doc.title.replace(/^Refund for\s+/, "");
  return (
    <FocalCard title={doc.title} body={doc.line}>
      <Buttons>
        {doc.undelivered ? (
          <PrimaryButton disabled={decide.isPending} onClick={() => decide.mutate({ id: doc.id, decision: "resend" }, { onError: (e) => toast.error(failure(e)) })}>
            Send it to {guest} again
          </PrimaryButton>
        ) : doc.payJob?.status === "cancelled" ? (
          <PrimaryButton disabled={cmd.isPending} onClick={() => cmd.mutate({ kind: "status", ticketId: doc.payJob!.id, body: { to: "todo", reason: "Reopened by a lead: the refund was sent and must be paid" } })}>
            Reopen the job
          </PrimaryButton>
        ) : null}
      </Buttons>
    </FocalCard>
  );
}
