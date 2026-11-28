import type { PlaybookProposal } from "@stayfix/contracts";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { PrimaryButton, QuietButton, TextButton } from "@/components/shell/buttons";
import { HeldPublish, useDecide } from "@/components/playbooks/decide";
import { ME } from "@/lib/api";
import { useBoardQuery, usePanel } from "@/lib/panel";
import { caseQuery } from "@/lib/queries";
import { Buttons, FocalCard, QuietTextButton, RowLoading } from "@/components/shell/page-parts";
import { Row } from "@/components/shell/rows";
import { dayMonth, when } from "@/lib/format";
import { bringBackProposal, failure, playbookQuery, proposalQuery } from "@/lib/queries-docs";

import { actorName, ChapterList } from "./-ref/chapter-list";
import { fromApi, fromNewPlaybook, markChanges } from "./-ref/chapters";
import { Failed, Foot, FootText, Lead, Loading, RefPage } from "./-ref/ref-page";

/** A playbook is every manager's: a partner manager's person reads a proposal (their own cases only) but does not decide it. */
const DECIDES = !ME.scope;

export const Route = createFileRoute("/playbooks/proposals/$proposalId")({ component: ProposalPage });

/**
 * What Fixie distilled from many cases (a new playbook, a change, a changed one): read it, then
 * publish or dismiss.
 */
function ProposalPage() {
  const { proposalId } = Route.useParams();
  const navigate = useNavigate();
  const { data: p, error, isPending, refetch } = useQuery(proposalQuery(proposalId));
  const back = { label: "Playbooks", onClick: () => void navigate({ to: "/playbooks" }) };

  if (isPending)
    return (
      <RefPage title="Playbook" back={back}>
        <Loading label="Loading Fixie’s suggestion" />
      </RefPage>
    );
  if (error)
    return (
      <RefPage title="Playbook" back={back}>
        <Failed title="This suggestion did not load" error={error} retry={() => void refetch()} />
      </RefPage>
    );
  return (
    <RefPage title={p.playbookTitle} back={back}>
      {p.kind === "change" && p.status === "pending" ? <PendingChange p={p} /> : <Draft p={p} />}
    </RefPage>
  );
}

/** A new playbook, or any proposal once decided: the draft as it reads (or now reads). */
function Draft({ p }: { p: PlaybookProposal }) {
  const { busy, holding, sending, undo, publish, dismiss } = useDecide(p);
  // Once decided, the playbook in force tells how it reads now. A new playbook that was thrown away
  // has none: its own draft is shown, plainly.
  const inForce = p.status === "published" || (p.status !== "pending" && p.kind === "change");
  const current = useQuery({ ...playbookQuery(p.playbookId), enabled: inForce });
  const now = current.data?.chapters;
  // Once decided, the playbook in force as it reads: a dismissed change's lines are not drawn in it
  // (nothing changed), a published one's are plain text now.
  const chapters = p.status !== "pending" && now ? fromApi(now) : p.kind === "change" ? [] : fromNewPlaybook(p.changes);
  const n = p.caseIds.length;
  const decided = !p.decidedAt ? "" : when(p.decidedAt).startsWith("today") ? "today" : `on ${dayMonth(p.decidedAt)}`;
  const by = actorName(p.decidedBy);

  return (
    <>
      {p.status === "pending" && holding && (
        <HeldPublish
          label={holding === "publish" ? `Published: ${p.playbookTitle}.` : "Thrown away."}
          sendingLabel={holding === "publish" ? "Publishing…" : "Throwing it away…"}
          sending={sending}
          undo={undo}
        />
      )}
      {p.status === "pending" && !holding && (
        // The decision's two halves side by side, both always there.
        <Decision kind="Suggested new playbook" title={p.finding} body={p.summary} ids={p.caseIds} casesLabel={`See the ${n} cases this was written from`}>
          {DECIDES && (
            <>
              <PrimaryButton disabled={busy} onClick={publish}>
                Publish this playbook
              </PrimaryButton>
              <QuietButton disabled={busy} onClick={dismiss}>
                Throw this draft away
              </QuietButton>
            </>
          )}
        </Decision>
      )}
      {p.status === "published" && (
        <Lead>
          {p.kind === "change" ? `Changed ${decided} by ${by}, on Fixie’s suggestion.` : `Published ${decided} by ${by}, from Fixie’s draft.`} Fixie uses {p.kind === "change" ? "the new version" : "it"} from the next case on.
        </Lead>
      )}
      {p.status === "dismissed" && (
        <Lead>
          Dismissed {decided} by {by}. Nothing changed. {p.replaced ? "A newer change replaced this one." : DECIDES && p.decidedBy?.type === "staff" && <BringBack p={p} />}
        </Lead>
      )}
      {inForce && current.error && !now ? (
        <Failed title="The playbook did not load" error={current.error} retry={() => void current.refetch()} />
      ) : inForce && current.isFetching && !now ? (
        <Loading label="Loading the playbook" />
      ) : chapters.length ? (
        <ChapterList chapters={chapters} />
      ) : (
        <FootText>The draft is empty.</FootText>
      )}
      {(p.status !== "pending" || holding) && (
        <Foot>
          <Cases ids={p.caseIds} label={p.status === "pending" ? `See the ${n} cases this was written from` : `Learned from ${n} cases.`} />
        </Foot>
      )}
    </>
  );
}

/** "Bring it back": a draft a person threw away waits for a decision again. */
function BringBack({ p }: { p: PlaybookProposal }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  return (
    <TextButton
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          qc.setQueryData(proposalQuery(p.id).queryKey, await bringBackProposal(p.id));
          await qc.invalidateQueries({ queryKey: ["playbooks"] });
        } catch (e) {
          toast.error(failure(e as Error));
        } finally {
          setBusy(false);
        }
      }}
    >
      Bring it back
    </TextButton>
  );
}

/** A change to an existing playbook: the current one, with the changed lines marked. */
function PendingChange({ p }: { p: PlaybookProposal }) {
  const { busy, blocked, holding, sending, undo, publish, dismiss } = useDecide(p);
  const base = useQuery(playbookQuery(p.playbookId));
  const n = p.caseIds.length;
  return (
    <>
      {holding ? (
        <HeldPublish
          label={holding === "publish" ? `Changed: ${p.summary.replace(/[.\s]+$/, "")}.` : "Kept as it is."}
          sendingLabel={holding === "publish" ? "Changing…" : "Keeping it as it is…"}
          sending={sending}
          undo={undo}
        />
      ) : (
        <Decision kind="Suggested change to this playbook" title={p.summary} body={p.finding} ids={p.caseIds} casesLabel={`See the ${n} cases`}>
          {DECIDES && (
            <>
              <PrimaryButton disabled={busy || !!blocked} onClick={publish}>
                Make this change
              </PrimaryButton>
              <QuietButton disabled={busy} onClick={dismiss}>
                Keep it as it is
              </QuietButton>
              {blocked && <p className="m-0 w-full text-sm text-muted-foreground">{blocked}</p>}
            </>
          )}
        </Decision>
      )}
      {base.isPending ? (
        <Loading label="Loading the playbook" />
      ) : base.error ? (
        <Failed title="The playbook did not load" error={base.error} retry={() => void base.refetch()} />
      ) : (
        <ChapterList chapters={markChanges(base.data.chapters, p.changes)} />
      )}
      {holding && (
        <Foot>
          <Cases ids={p.caseIds} label={`See the ${n} cases`} />
        </Foot>
      )}
    </>
  );
}

/** The cases a proposal was written from; each opens in the right panel by its id (closed ones too). */
function Cases({ ids, label }: { ids: string[]; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <CasesToggle label={label} open={open} onToggle={() => setOpen(!open)} />
      {open && <CaseRows ids={ids} />}
    </>
  );
}

function CasesToggle({ label, open, onToggle }: { label: string; open: boolean; onToggle: () => void }) {
  return (
    <QuietTextButton aria-expanded={open} onClick={onToggle}>
      {label}
    </QuietTextButton>
  );
}

/**
 * The decision with its evidence: the link to the cases right under the finding it supports, the
 * cases (when opened) under the buttons, so opening them never pushes the decision away.
 */
function Decision({ kind, title, body, ids, casesLabel, children }: { kind: string; title: string; body: string; ids: string[]; casesLabel: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <FocalCard className="mb-4" kind={kind} title={title} body={body}>
      <CasesToggle label={casesLabel} open={open} onToggle={() => setOpen(!open)} />
      {children && <Buttons>{children}</Buttons>}
      {open && <CaseRows ids={ids} />}
    </FocalCard>
  );
}

/** One row per case, loaded when the list opens: its title, where and how it ended; it opens on the right. */
function CaseRows({ ids }: { ids: string[] }) {
  const panel = usePanel();
  const q = useBoardQuery();
  const cases = useQueries({ queries: ids.map((id) => caseQuery(id, q)) });
  return (
    <div className="w-full pb-2" aria-busy={cases.some((c) => c.isPending)}>
      {cases.some((c) => c.isPending) && <span role="status" className="sr-only">Loading the cases</span>}
      {ids.map((id, i) => {
        const c = cases[i]!;
        // One grey row per case still loading, never its id.
        if (c.isPending) return <RowLoading key={id} i={i} />;
        if (!c.data) return <Row key={id} title="This case did not load" line={c.error ? failure(c.error) : ""} />;
        return <Row key={id} rowKey={id} title={c.data.card.title} line={c.data.subtitle} word={c.data.status} onClick={() => panel.openCase(id)} />;
      })}
    </div>
  );
}
