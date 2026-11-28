import type { PlaybookProposal } from "@stayfix/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { catalogueEntry, explainChange, suggestionIsAbout, getPlaybook, type Playbook } from "@stayfix/playbook";
import { cn } from "@stayfix/ui/lib/utils";
import { useState } from "react";
import { toast } from "sonner";

import { HeldPublish, useDecide } from "@/components/playbooks/decide";
import { FOCUS_RING, LINK, PrimaryButton, QuietButton } from "@/components/shell/buttons";
import { RowChevron } from "@/components/shell/rows";
import { Status } from "@/components/shell/status";
import { ME } from "@/lib/api";
import { bringBackProposal, failure, proposalsQuery } from "@/lib/queries-docs";

import { actorName } from "./-ref/chapter-list";
import { Failed, Loading, RefPage } from "./-ref/ref-page";
import { isToday, stamp } from "./-ref/stamp";
import { IdeaIcon } from "@stayfix/ui/compound/icon";
import { EmptyState } from "@/components/shell/empty-state";

/** A playbook is every manager's: a partner manager's person reads suggestions but does not decide them. */
const DECIDES = !ME.scope;

export const Route = createFileRoute("/playbooks/suggestions")({
  // `playbook`: only the suggestions about these playbooks (comma-separated), from a catalogue row's count.
  validateSearch: (s: Record<string, unknown>): { id?: string; playbook?: string } => ({
    ...(typeof s.id === "string" ? { id: s.id } : {}),
    ...(typeof s.playbook === "string" && s.playbook ? { playbook: s.playbook } : {}),
  }),
  component: SuggestionsPage,
});

const DAY = 86_400_000;
/** The day it was suggested, as a word: "Today", "Yesterday", "Mon", "Sat 5 Dec". */
function dayWord(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  const start = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((start(now) - start(d.getTime())) / DAY);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return d.toLocaleDateString("en-GB", { weekday: "short" });
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
}

const titleOf = (p: PlaybookProposal) => (p.kind === "new" ? `New playbook: ${p.playbookTitle}` : p.summary.replace(/[.\s]+$/, ""));
const fromOf = (p: PlaybookProposal) => (p.caseIds.length ? `${p.caseIds.length} ${p.caseIds.length === 1 ? "case" : "cases"}` : null);

/**
 * Suggestions: Fixie's suggested changes in one list, the one chosen read on the
 * right in a paragraph. Nothing changes until a person makes the change. Demo data: the
 * learner's two from the seeded history and three written in advance (seed/suggestions.ts).
 */
function SuggestionsPage() {
  const { id, playbook } = Route.useSearch();
  const navigate = useNavigate();
  const all = useQuery(proposalsQuery);
  const back = { label: "Playbooks", onClick: () => void navigate({ to: "/playbooks" }) };

  if (all.isPending)
    return (
      <RefPage title="Suggestions" back={back}>
        <Loading label="Loading the suggestions" />
      </RefPage>
    );
  if (all.error)
    return (
      <RefPage title="Suggestions" back={back}>
        <Failed title="The suggestions did not load" error={all.error} retry={() => void all.refetch()} />
      </RefPage>
    );

  const only = playbook?.split(",").filter(Boolean);
  const list = (all.data ?? []).filter((p) => !only || suggestionIsAbout(p, only));
  const newest = (a: PlaybookProposal, b: PlaybookProposal) => Date.parse(b.createdAt) - Date.parse(a.createdAt);
  const pending = list.filter((p) => p.status === "pending").sort(newest);
  const decided = list.filter((p) => p.status !== "pending" && p.decidedAt && Date.now() - Date.parse(p.decidedAt) < 30 * DAY);
  const rows = [...pending, ...decided];
  const chosen = rows.find((p) => p.id === id) ?? pending[0] ?? rows[0];

  return (
    <RefPage
      title="Suggestions"
      back={back}
      compact="flow"
      about={
        only ? (
          <>
            Changes Fixie suggests to {only.map((x) => catalogueEntry(x)?.title ?? x).join(" and ")}.{" "}
            <Link to="/playbooks/suggestions" className={LINK}>
              Show all suggestions
            </Link>
          </>
        ) : (
          "Changes Fixie suggests from closed cases. Nothing changes until a person makes the change."
        )
      }
      beside={pending.length > 0 ? <Status tone={DECIDES ? "attention" : "open"}>{`${pending.length} to decide`}</Status> : undefined}
    >
      {rows.length === 0 ? (
        <EmptyState mark={<IdeaIcon />} title="No suggestions" body="Fixie looks at closed cases every night and suggests changes here." />
      ) : (
        <div className="grid grid-cols-1 items-start gap-8 xl:grid-cols-[minmax(0,1fr)_460px]">
          <SuggestionTable pending={pending} decided={decided} chosen={chosen?.id} />
          {chosen && <Detail key={chosen.id} p={chosen} />}
        </div>
      )}
    </RefPage>
  );
}

const TH = "border-b border-border px-3 py-2 text-left text-sm leading-5 font-normal text-muted-foreground";
const TD = "border-b border-border px-3 py-2 align-middle leading-5";

/**
 * The list as the design draws it: a table of four columns, the one chosen grey; the decided ones
 * muted under "Decided". Rows keep their own height, whatever the suggestion beside it. Each row
 * opens its suggestion; its title is the link.
 */
function SuggestionTable({ pending, decided, chosen }: { pending: PlaybookProposal[]; decided: PlaybookProposal[]; chosen?: string }) {
  const row = (p: PlaybookProposal, quiet: boolean) => (
    <tr key={p.id} className={cn("relative hover:bg-muted/60", p.id === chosen && "bg-muted", quiet && "text-muted-foreground")}>
      <td className={cn(TD, !quiet && "font-medium")}>
        <Link
          to="/playbooks/suggestions"
          search={(prev) => ({ ...prev, id: p.id })}
          aria-current={p.id === chosen ? "true" : undefined}
          className={cn("after:absolute after:inset-0 after:content-['']", FOCUS_RING)}
        >
          {titleOf(p)}
        </Link>
      </td>
      <td className={TD}>{p.kind === "new" ? "New" : p.playbookTitle}</td>
      <td className={TD}>{fromOf(p)}</td>
      <td className={cn(TD, "whitespace-nowrap")}>
        {p.status === "pending" ? (
          dayWord(p.createdAt)
        ) : p.status === "published" ? (
          <Status tone="done" size="sm" className="bg-transparent px-0 text-muted-foreground">
            Made
          </Status>
        ) : (
          "Kept as it is"
        )}
      </td>
      <td className={cn(TD, "px-0 text-muted-foreground")}>
        <RowChevron />
      </td>
    </tr>
  );
  return (
    <div className="overflow-x-auto">
      <table aria-label="Suggestions" className="w-full min-w-[560px] border-collapse text-sm">
        <thead>
          <tr>
            <th className={TH}>Suggestion</th>
            <th className={cn(TH, "w-[150px]")}>Playbook</th>
            <th className={cn(TH, "w-[90px]")}>From</th>
            <th className={cn(TH, "w-[90px]")}>Suggested</th>
            <th className={cn(TH, "w-6 px-0")}>
              <span className="sr-only">Open</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {pending.map((p) => row(p, false))}
          {decided.length > 0 && (
            <tr>
              <td colSpan={5} className="px-3 pt-[18px] pb-2 align-middle">
                <DecidedHeading />
              </td>
            </tr>
          )}
          {decided.map((p) => row(p, true))}
        </tbody>
      </table>
    </div>
  );
}

function DecidedHeading() {
  return (
    <span className="flex items-baseline gap-2 text-base font-semibold text-foreground">
      Decided<span className="text-sm font-normal text-muted-foreground">last 30 days</span>
    </span>
  );
}

/** One suggestion: what it is about, a paragraph, what it changes, and the decision. */
function Detail({ p }: { p: PlaybookProposal }) {
  const navigate = useNavigate();
  const { busy, blocked, holding, sending, undo, publish, dismiss } = useDecide(p);
  const n = p.caseIds.length;
  const before = p.kind === "change" ? (getPlaybook(p.playbookId) ?? catalogueEntry(p.playbookId)) : undefined;
  const explained = before ? explainChange(before, p.draft as Playbook) : null;
  const rows = explained
    ? [{ label: "Changes", value: explained.changes }, ...(explained.guestReads ? [{ label: "The guest reads", value: explained.guestReads }] : [])]
    : p.changes.flatMap((c) => [...c.added.map((line) => ({ label: c.chapter, value: line })), ...c.removed.map((line) => ({ label: c.chapter, value: `No longer: ${line}` }))]);
  return (
    <aside className="flex min-w-0 flex-col gap-4 border-t border-border pt-6 xl:sticky xl:top-4 xl:border-t-0 xl:border-l xl:pt-0 xl:pl-6">
      <div className="flex flex-col">
        <span className="text-sm text-muted-foreground">
          {p.kind === "new" ? (
            "Suggested new playbook"
          ) : (
            <>
              Suggested change to{" "}
              <Link to="/playbooks/$id" params={{ id: p.playbookId }} className={LINK}>
                {p.playbookTitle}
              </Link>
            </>
          )}{" "}
          · {dayWord(p.createdAt).toLowerCase()}
        </span>
        <h3 className="m-0 text-lg leading-6 font-bold">{titleOf(p)}</h3>
      </div>
      <p className="m-0 text-sm !leading-[1.6]">
        {p.finding}
        {explained ? ` ${explained.effect}` : p.kind === "new" && p.summary ? ` ${p.summary}` : ""}
      </p>
      {rows.length > 0 && (
        <dl className="m-0 grid grid-cols-[150px_minmax(0,1fr)] gap-x-3 gap-y-2 py-2 text-sm">
          {rows.map((c, i) => (
            <div key={i} className="contents">
              <dt className="text-muted-foreground">{c.label}</dt>
              <dd className="m-0">{c.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {n > 0 && (
        <div>
          <QuietButton onClick={() => void navigate({ to: "/playbooks/proposals/$proposalId", params: { proposalId: p.id } })}>See the {n} cases</QuietButton>
        </div>
      )}
      {p.status === "pending" ? (
        holding ? (
          <HeldPublish label={holding === "publish" ? `Changed: ${titleOf(p)}.` : "Kept as it is."} sendingLabel={holding === "publish" ? "Changing…" : "Keeping it as it is…"} sending={sending} undo={undo} />
        ) : DECIDES ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <PrimaryButton disabled={busy || !!blocked} onClick={publish}>
                Make this change
              </PrimaryButton>
              <QuietButton disabled={busy} onClick={dismiss}>
                Keep it as it is
              </QuietButton>
            </div>
            {blocked && <p className="m-0 text-sm text-muted-foreground">{blocked}</p>}
          </div>
        ) : null
      ) : (
        <Decided p={p} />
      )}
    </aside>
  );
}

/** A decided suggestion: who decided and when; one dismissed today can be brought back. */
function Decided({ p }: { p: PlaybookProposal }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
      <span>
        {p.status === "published" ? "Made" : "Kept as it is"} by {actorName(p.decidedBy)}, {stamp(p.decidedAt!)}.
      </span>
      {DECIDES && p.status === "dismissed" && p.decidedBy?.type === "staff" && p.decidedAt && isToday(p.decidedAt) && !p.replaced && (
        <QuietButton
          size="sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await bringBackProposal(p.id);
              await qc.invalidateQueries({ queryKey: ["playbooks"] });
            } catch (e) {
              toast.error(failure(e as Error));
            } finally {
              setBusy(false);
            }
          }}
        >
          Bring it back
        </QuietButton>
      )}
    </div>
  );
}
