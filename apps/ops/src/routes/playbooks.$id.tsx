import type { PlaybookDetail, PlaybookProposal, PlaybookVersion, Team } from "@stayfix/contracts";
import { catalogueEntry, flowKeyOf, flowOf, GROUP_LABEL, lanesOf, validatePlaybook, type Playbook, type PlaybookFlow } from "@stayfix/playbook";
import { cn } from "@stayfix/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import { QuietTextButton } from "@/components/docs/ui";
import { PrimaryButton, QuietButton } from "@/components/shell/buttons";
import { Status, TEAM_ONLY_SURFACE } from "@/components/shell/status";
import { FlowLanes } from "@/components/playbooks/flow-lanes";
import { FlowList, NodeDetail, NodeDetailBar } from "@/components/playbooks/flow-list";
import { HeldPublish, useDecide } from "@/components/playbooks/decide";
import { PersonDraftBar, useDraftEdits } from "@/components/playbooks/draft-bar";
import { addJob, addRule, DraftEditor } from "@/components/playbooks/draft-editor";
import { ApiError, ME } from "@/lib/api";
import { usePanel } from "@/lib/panel";
import { failure, mayEditPlaybooks, meQuery, openDraft, playbookQuery, proposalsQuery, restorePlaybookVersion, teamsQuery } from "@/lib/queries-docs";

import { actorName } from "./-ref/chapter-list";
import { Failed, FootText, Group, Loading, RefPage } from "./-ref/ref-page";
import { stamp } from "./-ref/stamp";

export const Route = createFileRoute("/playbooks/$id")({
  // `step`: the step (or end) the detail shows, by the trace's keys, so a case links to it.
  // `draft`: a pending suggestion (or a person's draft) shown on the flow, its changed steps tinted.
  // `edit`: editing the person's open draft: Edit opens it (or the one already open).
  validateSearch: (s: Record<string, unknown>): { step?: string; draft?: string; edit?: boolean } => ({
    ...(typeof s.step === "string" ? { step: s.step } : {}),
    ...(typeof s.draft === "string" ? { draft: s.draft } : {}),
    ...(s.edit === true || s.edit === "true" || s.edit === 1 ? { edit: true } : {}),
  }),
  component: PlaybookPage,
});

/** Which step a suggestion is about, by the chapter its change is in. */
const CHAPTER_STEP: Record<string, (f: PlaybookFlow) => string | undefined> = {
  "Fixie asks first": () => "intake",
  "The guest tries": () => "self_serve",
  // A rule that skips the steps (F28) is about the steps; another hand-over rule about the rules.
  "People take over when": (f) => (f.nodes.some((n) => n.key === "self_serve") ? "self_serve" : f.nodes.find((n) => n.kind === "rule")?.key),
  "Work that opens": (f) => f.nodes.find((n) => n.kind === "ticket")?.key,
  "Documents Fixie writes": (f) => f.nodes.find((n) => n.kind === "ticket")?.key,
  // A staff tip about the decision (a refund's amount) is about the decision.
  "Do not miss": (f) => f.nodes.find((n) => n.kind === "decision")?.key ?? "start",
};

/**
 * A playbook as a workflow: flow A, the steps on one rail with their ends, the
 * chosen step's detail beside it. A catalogue-only workflow is drawn from its data; the engine
 * does not run it yet, so it has no counts and no history. `?draft=` shows a pending suggestion on the
 * flow with a draft bar; `?edit` edits the person's own draft: the step's fields in its
 * detail, checked by the api as they are typed, Publish and Discard on the draft bar.
 */
function PlaybookPage() {
  const { id } = Route.useParams();
  const { step, draft, edit } = Route.useSearch();
  const navigate = useNavigate();
  const entry = catalogueEntry(id);
  const catalogueOnly = !!entry?.catalogueOnly;
  // A catalogue-only workflow answers too: its data, no counts, no history.
  const { data, error, isPending, refetch } = useQuery(playbookQuery(id));
  const { data: proposals } = useQuery(proposalsQuery);
  const { data: teams } = useQuery(teamsQuery);
  const { data: me } = useQuery(meQuery);
  const qc = useQueryClient();
  const canEdit = mayEditPlaybooks(me) && !catalogueOnly;
  const mine = canEdit ? (data?.draft ?? null) : null;
  const open = useMutation({
    mutationFn: () => openDraft(id),
    onSuccess: (d) => {
      qc.setQueryData(playbookQuery(id).queryKey, (x: PlaybookDetail | undefined) => (x ? { ...x, draft: d } : x));
      void navigate({ to: "/playbooks/$id", params: { id }, search: { ...(step ? { step } : {}), edit: true }, replace: true });
    },
    onError: (e: Error) => toast.error(failure(e)),
  });
  const back = { label: "Playbooks", onClick: () => void navigate({ to: "/playbooks" }) };

  if (isPending)
    return (
      <RefPage title="Playbook" back={back}>
        <Loading label="Loading the playbook" />
      </RefPage>
    );
  if (error && !entry)
    return (
      <RefPage title="Playbook" back={back}>
        <Failed title="This playbook did not load" error={error} retry={() => void refetch()} />
      </RefPage>
    );

  const playbook = (catalogueOnly ? entry : (data?.playbook as Playbook | undefined)) ?? entry;
  if (!playbook)
    return (
      <RefPage title="Playbook" back={back}>
        <FootText>No playbook {id}.</FootText>
      </RefPage>
    );
  // Refunds run on the catch-all while the engine does not run Refund request: its suggestions name it by title.
  const pending = (proposals ?? []).filter((p) => p.status === "pending" && p.kind === "change" && (p.playbookId === id || (catalogueOnly && p.playbookTitle === playbook.title)));
  const shown = draft ? pending.find((p) => p.id === draft) : undefined;
  const editing = !!(edit && mine && !shown);
  return (
    <PlaybookView
      key={editing ? mine!.id : "read"}
      {...{ id, data, playbook, catalogueOnly, pending, shown, teams, step, draft, back }}
      editing={editing ? mine! : null}
      onEdit={canEdit ? () => (mine ? void navigate({ to: "/playbooks/$id", params: { id }, search: { ...(step ? { step } : {}), edit: true }, replace: true }) : open.mutate()) : undefined}
      editLabel={mine ? "Edit the draft" : "Edit"}
      opening={open.isPending}
      leave={() => void navigate({ to: "/playbooks/$id", params: { id }, search: step ? { step } : {}, replace: true })}
    />
  );
}

/** The flow, read or edited: split from the page so a draft's edits live as long as the draft is open. */
function PlaybookView({
  id,
  data,
  playbook,
  catalogueOnly,
  pending,
  shown,
  teams,
  step,
  draft,
  back,
  editing,
  onEdit,
  editLabel,
  opening,
  leave,
}: {
  id: string;
  data: PlaybookDetail | undefined;
  playbook: Playbook;
  catalogueOnly: boolean;
  pending: PlaybookProposal[];
  shown: PlaybookProposal | undefined;
  teams: Team[] | undefined;
  step: string | undefined;
  draft: string | undefined;
  back: { label: string; onClick: () => void };
  editing: PlaybookProposal | null;
  onEdit?: () => void;
  editLabel: string;
  opening: boolean;
  leave: () => void;
}) {
  const navigate = useNavigate();
  const panel = usePanel();
  const edits = useDraftEdits(id, editing ?? EMPTY_DRAFT);
  const vars = guestCommsPeople(teams);
  // Counts only from traces: a catalogue-only workflow, or one no case has followed yet, shows "—".
  const cases = data?.summary.cases ?? null;
  const now = flowOf(playbook, data?.flowStats, vars, cases);
  const after = editing ? edits.local : shown ? ({ ...playbook, ...(shown.draft as Playbook) } as Playbook) : null;
  const flow = after ? flowOf(after, data?.flowStats, vars, cases) : now;
  const changed = after ? changedSteps(now, flow) : undefined;
  // New: a key the playbook in force has not; a rule is matched by its words too (a rule put first takes the first rule's key).
  const added = after ? new Set(flow.nodes.filter((n) => !now.nodes.some((b) => b.key === n.key && (n.kind !== "rule" || b.title === n.title))).map((n) => n.key)) : undefined;
  const marks: Record<string, { id: string; title: string }> = {};
  for (const p of pending) {
    const at = p.changes.map((c) => CHAPTER_STEP[c.chapter]?.(flow)).find(Boolean);
    if (at && !marks[at]) marks[at] = { id: p.id, title: p.summary.replace(/[.\s]+$/, "") };
  }
  const select = (key: string) => void navigate({ to: "/playbooks/$id", params: { id }, search: { ...(draft ? { draft } : {}), ...(editing ? { edit: true } : {}), step: key }, replace: true });
  // `step` may be a trace's key (a case's Work page links by it): `flowKeyOf` finds it on the flow.
  const at = step ? flowKeyOf(flow, step) : null;
  const node = flow.nodes.find((n) => n.key === at) ?? (step ? null : (flow.nodes.find((n) => marks[n.key]) ?? flow.nodes[0] ?? null));
  const end = flow.ends.find((e) => e.key === at) ?? null;
  const { label } = GROUP_LABEL[flow.group];
  const lanesAllowed = !editing && !shown;
  const about = flow.about
    ? flow.about
    : catalogueOnly
      ? `${label} · shown here before Fixie runs it: no case follows it yet.`
      : `${label} · used in ${cases ?? 0} ${cases === 1 ? "case" : "cases"}. Click a step to see what the guest reads.`;

  return (
    <RefPage
      title={data?.summary.title ?? playbook.title}
      back={back}
      compact="flow"
      wide={lanesAllowed}
      beside={pending.length > 0 && !shown && !editing ? <Status tone={ME.scope ? "open" : "attention"}>{pending.length === 1 ? "1 suggestion" : `${pending.length} suggestions`}</Status> : undefined}
      aside={
        <span className="flex gap-2">
          {/* Fixie beside the playbook: it reads its numbers, and writes in the draft for a lead. */}
          {!panel.fixie && (
            <QuietButton size="sm" onClick={panel.toggleFixie}>
              Ask Fixie
            </QuietButton>
          )}
          {editing ? (
            <QuietButton size="sm" onClick={leave}>
              Done
            </QuietButton>
          ) : onEdit && !shown ? (
            <QuietButton size="sm" disabled={opening} onClick={onEdit}>
              {opening ? "Opening…" : editLabel}
            </QuietButton>
          ) : null}
        </span>
      }
    >
      {/* Flow B, the lanes, from 1100px wide when reading; flow A below that, when editing and on a draft. */}
      <div className="@container">
        {!editing && <p className={cn("m-0 -mt-1 pb-4 text-sm text-muted-foreground", lanesAllowed && "@min-[1100px]:hidden")}>{about}</p>}
        {shown && <DraftBar p={shown} changes={changed?.size ?? 0} />}
        {editing && <PersonDraftBar playbookId={id} draft={editing} changes={changed?.size ?? 0} problems={edits.problems.length} saving={edits.saving} onDone={leave} />}

        {lanesAllowed && (
          <div className="hidden flex-col gap-3 @min-[1100px]:flex">
            {/* The lanes choose nothing until a step is clicked (or linked); the bar under them comes with the choice. */}
            <FlowLanes lanes={lanesOf(playbook, flow, vars)} selected={step ? (end?.key ?? node?.key ?? null) : null} onSelect={select} marks={marks} />
            {step && <NodeDetailBar node={end ? null : node} end={end} mark={node ? marks[node.key] : undefined} />}
          </div>
        )}
        <div className={cn("@container", lanesAllowed && "@min-[1100px]:hidden")}>
          <div className="grid grid-cols-1 gap-6 @5xl:grid-cols-[minmax(0,1fr)_408px]">
            <div className="flex min-w-0 flex-col gap-4">
              <FlowList
                flow={flow}
                selected={end?.key ?? node?.key ?? null}
                onSelect={select}
                marks={shown || editing ? undefined : marks}
                changed={changed}
                added={added}
                editing={editing ? { readsNow: Object.fromEntries(now.nodes.flatMap((n) => (n.detail.guestReads ? [[n.key, n.detail.guestReads]] : []))) } : undefined}
              />
              {/* A step a lead adds to the draft: the kinds a playbook's own fields hold. */}
              {editing && (
                <div className="flex flex-wrap gap-2">
              {(
                [
                  ["Add a rule", addRule],
                  ["Add a job", addJob],
                ] as const
              ).map(([label, make]) => (
                <QuietButton
                  key={label}
                  size="sm"
                  onClick={() => {
                    const x = make(edits.local);
                    edits.change(x);
                    select(x.key);
                  }}
                >
                  {label}
                </QuietButton>
              ))}
                </div>
              )}
            </div>
            <NodeDetail
              node={end ? null : node}
              end={end}
              mark={node && !shown && !editing ? marks[node.key] : undefined}
              editor={editing && node && !end ? <DraftEditor key={node.key} playbook={edits.local} nodeKey={node.key} kind={node.kind} onChange={edits.change} problems={edits.problems} /> : undefined}
            />
          </div>
        </div>
      </div>
      {!catalogueOnly && data?.history && data.history.length > 1 && <History playbookId={id} versions={data.history} />}
    </RefPage>
  );
}

/** Read mode has no draft: the hook is called all the same (hooks always run) on this empty one. */
const EMPTY_DRAFT = { id: "", draft: {} } as PlaybookProposal;

/** Guest communication's colleague on duty (who joins when a guest asks for a person) and its lead, by first name. */
function guestCommsPeople(teams: Team[] | undefined): { onDuty?: string; lead?: string } {
  const t = teams?.find((x) => x.kind === "guest_communication" && x.managerId === "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f");
  const first = (id: string | null | undefined) => t?.people?.find((p) => p.id === id)?.name.split(" ")[0];
  return { onDuty: first(t?.onDutyId), lead: first(t?.leadId) };
}

/** Steps whose words a draft changes, or that it adds. A rule repeats the job's guest line in its detail: that change is the job's. */
function changedSteps(before: PlaybookFlow, after: PlaybookFlow): Set<string> {
  const text = (n: PlaybookFlow["nodes"][number]) => JSON.stringify([n.title, n.lines, n.kind === "rule" ? { ...n.detail, guestReads: null } : n.detail]);
  return new Set(after.nodes.filter((n) => {
    const b = before.nodes.find((x) => x.key === n.key);
    return !b || text(b) !== text(n);
  }).map((n) => n.key));
}

/**
 * A suggestion's draft on the flow: "Draft", how many steps it changes, who wrote it, whether the
 * checks pass, and the decision. It publishes through its decision and "Discard"
 * keeps the playbook as it is (both held with an Undo).
 */
function DraftBar({ p, changes }: { p: PlaybookProposal; changes: number }) {
  const { busy, blocked, holding, sending, undo, publish, dismiss } = useDecide(p);
  const problems = validatePlaybook(p.draft);
  return (
    <div className={`mb-4 flex min-h-14 flex-wrap items-center gap-x-5 gap-y-2 rounded-2xl border border-border py-2 pr-3 pl-6 ${TEAM_ONLY_SURFACE}`}>
      <span className="text-sm">Draft</span>
      <span className="min-w-0 flex-1 text-sm">
        {changes === 1 ? "1 change" : `${changes} changes`} · written by Fixie · {blocked ?? (problems.length ? `${problems.length === 1 ? "1 check fails" : `${problems.length} checks fail`}` : "checks pass")}
      </span>
      {holding ? (
        <HeldPublish label={holding === "publish" ? "Published." : "Discarded."} sendingLabel={holding === "publish" ? "Publishing…" : "Discarding…"} sending={sending} undo={undo} />
      ) : (
        !ME.scope && (
          <span className="flex gap-2">
            <QuietButton size="sm" disabled={busy} onClick={dismiss}>
              Discard
            </QuietButton>
            <PrimaryButton size="sm" disabled={busy || problems.length > 0 || !!blocked} onClick={publish}>
              Publish
            </PrimaryButton>
          </span>
        )
      )}
    </div>
  );
}

/** What a version changed, in one sentence (the proposal's own summary, or where it went back to). */
function versionTitle(v: PlaybookVersion): string {
  if (v.id === "code") return "The first version";
  if (v.restoredFrom) return v.restoredFrom.id === "code" || !v.restoredFrom.publishedAt ? "Went back to the first version" : `Went back to the version from ${stamp(v.restoredFrom.publishedAt)}`;
  return v.summary?.replace(/[.\s]+$/, "") ?? "Changed";
}

/**
 * The playbook's history: each published change with who, when and what it
 * changed, newest first, the one in use on top. "Go back to this version" publishes that earlier
 * state again as a new change by the person who clicked: nothing is deleted, and the way forward
 * stays in the list.
 */
function History({ playbookId, versions }: { playbookId: string; versions: PlaybookVersion[] }) {
  const qc = useQueryClient();
  const [done, setDone] = useState<string | null>(null);
  const back = useMutation({
    mutationFn: (v: PlaybookVersion) => restorePlaybookVersion(playbookId, v.id),
    onSuccess: (d: PlaybookDetail, v) => {
      qc.setQueryData(playbookQuery(playbookId).queryKey, d);
      void qc.invalidateQueries({ queryKey: ["playbooks"] });
      setDone(`${versionTitle(d.history?.[0] ?? v)}. Fixie uses this version from now on.`);
    },
    onError: (e: Error) => {
      const problems = e instanceof ApiError ? (e.body as { issues?: string[] } | undefined)?.issues : undefined;
      toast.error(problems?.length ? `This version can't be used again: ${problems.join("; ")}` : failure(e));
    },
  });
  return (
    <Group label="Changes">
      {done && (
        <p role="status" className="m-0 mb-2 flex min-h-11 items-center text-muted-foreground">
          {done}
        </p>
      )}
      {versions.map((v) => (
        <div key={v.id} className="flex min-h-[80px] w-full items-center gap-6 py-4">
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-base font-medium tracking-[-0.01em]">{versionTitle(v)}</span>
            <span className="text-base text-muted-foreground">
              {v.publishedAt ? `${actorName(v.publishedBy)}, ${stamp(v.publishedAt)}` : "As it came with StayFix"}
              {/* A version today's checks refuse: Fixie uses the one before, and says why here. */}
              {v.notUsed ? `. Fixie can't use it: ${v.notUsed}` : null}
            </span>
          </span>
          {/* "In use" on the one in force; no going back to one that reads the same (it would change nothing) or that can't be used. */}
          {v.current ? (
            <span className="shrink-0 text-base text-muted-foreground">In use</span>
          ) : v.notUsed ? (
            <span className="shrink-0 text-base text-muted-foreground">Not used</span>
          ) : ME.scope || v.sameAsInUse ? null : (
            <QuietTextButton className="mx-0 shrink-0" disabled={back.isPending} onClick={() => back.mutate(v)}>
              {back.isPending && back.variables?.id === v.id ? "Going back…" : "Go back to this version"}
            </QuietTextButton>
          )}
        </div>
      ))}
    </Group>
  );
}
