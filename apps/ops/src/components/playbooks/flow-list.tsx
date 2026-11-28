import type { FlowEnd, FlowNode, PlaybookFlow } from "@stayfix/playbook";
import { cn } from "@stayfix/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { Fragment, type ReactNode } from "react";

import { FOCUS_RING, LINK } from "@/components/shell/buttons";
import { Status, TeamOnly, TEAM_ONLY_SURFACE } from "@/components/shell/status";

import { StepMark } from "./step-mark";

/** A playbook line with its `*marked*` words in bold ("within *2 h*") and `~~gone~~` words struck (what a draft replaces). */
export function Marked({ text }: { text: string }): ReactNode {
  const parts = text.split(/(\*[^*]+\*|~~[^~]+~~)/);
  return parts.map((p, i) =>
    p.startsWith("~~") ? (
      <s key={i} className="text-muted-foreground">
        {p.slice(2, -2)}
      </s>
    ) : p.startsWith("*") && p.length > 2 ? (
      <strong key={i} className="font-medium text-foreground">
        {p.slice(1, -1)}
      </strong>
    ) : (
      <Fragment key={i}>{p}</Fragment>
    ),
  );
}

/**
 * Flow A: the playbook from top to bottom on one rail, each step a card that opens
 * its detail on the right, each way out a line to an end. Shape says the step's kind. A step a
 * suggestion is about carries "1 suggestion"; a step a draft changes is tinted.
 */
export function FlowList({
  flow,
  selected,
  onSelect,
  marks,
  changed,
  added,
  before,
  editing,
}: {
  flow: PlaybookFlow;
  selected: string | null;
  onSelect: (key: string) => void;
  /** A pending suggestion per step key (its link). */
  marks?: Record<string, { id: string; title: string }>;
  /** Steps a draft adds or changes. */
  changed?: Set<string>;
  /** Of those, the steps it adds. */
  added?: Set<string>;
  /**
   * A person's own draft: the playbook as it is now. Changed and added steps say so
   * in their small line ("changed in this draft", New), what the draft replaces is struck, its new ends
   * read "new". Without it a draft is a suggestion's: its steps tinted.
   */
  before?: PlaybookFlow;
  /**
   * Editing a draft: the flow as its steps only, no counts and no ends, and on a step
   * whose guest line the draft changes, what the guest reads now beside what they read in the draft.
   */
  editing?: { readsNow: Record<string, string> };
}) {
  return (
    <ol aria-label={`${flow.title}, step by step`} className="m-0 flex min-w-0 list-none flex-col p-0">
      {flow.nodes.map((n, i) => (
        <li key={n.key} className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-3 @3xl:grid-cols-[28px_minmax(0,1fr)_236px]">
          <span className="relative">
            <span aria-hidden="true" className={cn("absolute left-[13px] w-[1.5px] bg-foreground/24", i === 0 ? "top-6" : "top-0", i === flow.nodes.length - 1 ? "h-6" : "bottom-0")} />
            {/* On the rail a visit is a plain circle; the catalogue's strip keeps the vocabulary's shape. */}
            <StepMark kind={n.kind === "visit" ? "intake" : n.kind} size={16} className="absolute top-4 left-1.5" />
          </span>
          <NodeCard
            n={before ? personDraftNode(n, before) : editing ? editingNode(n) : n}
            selected={selected === n.key}
            onSelect={() => onSelect(n.key)}
            mark={marks?.[n.key]}
            changed={changed?.has(n.key) ? (added?.has(n.key) ? "added" : "changed") : null}
            person={!!before}
            readsNow={editing && changed?.has(n.key) && !added?.has(n.key) && n.detail.guestReads && editing.readsNow[n.key] !== undefined && editing.readsNow[n.key] !== n.detail.guestReads ? { now: editing.readsNow[n.key]!, draft: n.detail.guestReads } : undefined}
          />
          {!editing && (
            <span className="col-start-2 flex flex-col gap-2 pb-3 @3xl:col-start-3 @3xl:pt-3">
              {flow.ends.filter((e) => e.from === n.key).map((e) => (
                <EndPill key={e.key} e={before && !before.ends.some((b) => b.key === e.key) ? { ...e, count: "new" } : e} selected={selected === e.key} onSelect={() => onSelect(e.key)} />
              ))}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

/** A step while editing: its kind and size in the small line, its title; a rule keeps what it does; no counts. */
function editingNode(n: FlowNode): FlowNode {
  return { ...n, label: n.label.split(",")[0]!, lines: n.kind === "rule" ? n.lines : [], outcomes: [] };
}

/** In a person's draft, a step's line that replaces "as soon as possible" with booking a visit shows what goes. */
function personDraftNode(n: FlowNode, before: PlaybookFlow): FlowNode {
  const was = before.nodes.find((b) => b.key === n.key);
  if (!was?.lines.some((l) => l.includes("as soon as possible"))) return n;
  return { ...n, lines: n.lines.map((l) => l.replace("visit: *book a visit*", "visit: ~~as soon as possible~~ *book a visit*")) };
}

function NodeCard({
  n,
  selected,
  onSelect,
  mark,
  changed,
  person,
  readsNow,
}: {
  n: FlowNode;
  selected: boolean;
  onSelect: () => void;
  mark?: { id: string; title: string };
  changed: "added" | "changed" | null;
  person?: boolean;
  readsNow?: { now: string; draft: string };
}) {
  if (person && changed)
    return (
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? "true" : undefined}
        className={cn("mb-3 flex w-full cursor-pointer flex-col gap-1 rounded-xl border border-border bg-background px-4 py-3 text-left hover:bg-muted/60", selected && "border-foreground bg-muted", FOCUS_RING)}
      >
        <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {changed === "added" ? n.label : `${n.label.split(" · ")[0]} · changed in this draft`}
          <Status tone="open" size="sm">
            {changed === "added" ? "New" : "Changed"}
          </Status>
        </span>
        <span className="text-base font-semibold">{n.title}</span>
        {n.lines.map((l) => (
          <span key={l} className="text-sm text-muted-foreground">
            <Marked text={l} />
          </span>
        ))}
      </button>
    );
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "mb-[10px] flex w-full cursor-pointer flex-col gap-1 rounded-xl border border-border bg-background px-4 py-3 text-left hover:bg-muted/60",
        selected && "border-foreground bg-muted",
        changed && "border-tint-rim bg-tint",
        FOCUS_RING,
      )}
    >
      <span className="flex items-start gap-2 text-sm text-muted-foreground">
        <span className="min-w-0 flex-1">{n.label}</span>
        {mark && (
          <Status tone="attention" size="sm">
            1 suggestion
          </Status>
        )}
        {changed && (
          <Status tone="open" size="sm">
            {changed === "added" ? "Added in this draft" : readsNow ? "Wording changed" : "Changed in this draft"}
          </Status>
        )}
      </span>
      <span className="text-base font-semibold">{n.title}</span>
      {n.lines.map((l) => (
        <span key={l} className="text-sm text-muted-foreground">
          <Marked text={l} />
        </span>
      ))}
      {readsNow && (
        <span className="mt-2 grid grid-cols-2 gap-2 text-sm">
          {(
            [
              ["The guest reads now", readsNow.now],
              ["In this draft", readsNow.draft],
            ] as const
          ).map(([label, text]) => (
            <span key={label} className="flex flex-col gap-2 rounded-xl border border-tint-rim bg-background/60 px-3 py-[10px]">
              <span className="text-muted-foreground">{label}</span>
              <span>{text}</span>
            </span>
          ))}
        </span>
      )}
      {n.outcomes.length > 0 && (
        <span className="mt-[6px] flex flex-col gap-[6px]">
          {n.outcomes.map((o) => (
            <span key={o.label} className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">{o.arrow}</span>
              {o.label}
              {/* No traces yet (a workflow the engine does not run, or no case has followed it): "—". */}
              <span className="ml-auto text-muted-foreground tabular-nums">{o.count ?? "—"}</span>
            </span>
          ))}
        </span>
      )}
    </button>
  );
}

function EndPill({ e, selected, onSelect }: { e: FlowEnd; selected: boolean; onSelect: () => void }) {
  return (
    <span className="flex items-center gap-2">
      <span aria-hidden="true" className="relative h-[1.5px] w-7 shrink-0 bg-foreground/24 after:absolute after:top-[-3.5px] after:right-[-1px] after:border-y-4 after:border-l-[6px] after:border-y-transparent after:border-l-foreground/24" />
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? "true" : undefined}
        className={cn("flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 rounded-full border border-border bg-background px-3 py-[6px] text-left text-sm hover:bg-muted/60", selected && "border-foreground bg-muted", FOCUS_RING)}
      >
        <span className="min-w-0">{e.label}</span>
        <span className="text-muted-foreground tabular-nums">{e.count ?? "—"}</span>
      </button>
    </span>
  );
}

/** A label and its value per row, the label column as wide as the design draws it. */
function Facts({ rows, className }: { rows: { label: string; value: string }[]; className?: string }) {
  return (
    <dl className={cn("m-0 grid grid-cols-[150px_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm", className)}>
      {rows.map((f, i) => (
        <div key={i} className="contents">
          <dt className="text-muted-foreground">{f.label}</dt>
          <dd className="m-0">
            <Marked text={f.value} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** "● 1 suggestion" and its title as one line of text, the link wrapping like words. */
function SuggestionLine({ mark }: { mark: { id: string; title: string } }) {
  return (
    <p className="m-0 text-sm leading-6">
      <Status tone="attention" size="sm" className="mr-1 align-top">
        1 suggestion
      </Status>
      <Link to="/playbooks/suggestions" search={{ id: mark.id }} className={LINK}>
        {mark.title}
      </Link>
    </p>
  );
}

function GuestReads({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex flex-col gap-2">
      <h4 className="m-0 text-base font-semibold">{title}</h4>
      <p className="m-0 rounded-xl bg-muted px-[14px] py-[10px] text-sm">{text}</p>
    </div>
  );
}

/** The step chosen: its facts, what the guest reads there, the staff tip (Team only), its suggestion. */
export function NodeDetail({ node, end, mark, editor }: { node: FlowNode | null; end: FlowEnd | null; mark?: { id: string; title: string }; editor?: ReactNode }) {
  const aside = "flex min-w-0 flex-col gap-4 border-t border-border pt-6 @5xl:border-t-0 @5xl:border-l @5xl:pt-0 @5xl:pl-6";
  if (end)
    return (
      <aside className={aside}>
        <div className="flex flex-col">
          <span className="text-sm text-muted-foreground">End</span>
          <h3 className="m-0 text-lg font-bold">{end.label}</h3>
        </div>
        <p className="m-0 text-sm text-muted-foreground">{/^\d+$/.test(end.count ?? "") ? `${end.count} cases ended here in the last 30 days.` : "No case has ended here in the last 30 days."}</p>
      </aside>
    );
  if (!node) return null;
  const d = node.detail;
  // The design puts a decision's suggestion under what the guest reads (it changes the amount), any other step's under its title.
  const markBelow = node.kind === "decision";
  const dense = !!(d.note || d.outcomes?.length || (mark && !markBelow));
  return (
    <aside className={aside}>
      <div className="flex flex-col">
        <span className="text-sm text-muted-foreground">{d.kicker}</span>
        <h3 className="m-0 text-lg font-bold">{d.heading}</h3>
      </div>
      {mark && !markBelow && <SuggestionLine mark={mark} />}
      <StepFacts d={d} dense={dense} />
      {d.guestReads ? (
        <GuestReads title={d.guestReadsAfter ? "What the guest reads while waiting" : "What the guest reads"} text={d.guestReads} />
      ) : (
        <p className="m-0 text-sm text-muted-foreground">The guest does not see this step.</p>
      )}
      {d.guestReadsAfter && <GuestReads title="After the decision" text={d.guestReadsAfter} />}
      {d.staffTip && (
        <div className={cn("flex flex-col gap-[6px] rounded-xl border border-border px-[14px] py-3 text-sm", TEAM_ONLY_SURFACE)}>
          <TeamOnly what="staff tip" className="h-auto gap-[6px]" />
          <span>{d.staffTip}</span>
        </div>
      )}
      {mark && markBelow && <SuggestionLine mark={mark} />}
      {editor}
    </aside>
  );
}

/** A step's facts: the table of what Fixie answers from, or label and value rows; the note; how it went. */
function StepFacts({ d, dense }: { d: FlowNode["detail"]; dense: boolean }) {
  return (
    <>
      {d.factsHead ? (
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th className="w-[156px] border-b border-border pt-2 pb-2 text-left font-normal text-muted-foreground">{d.factsHead[0]}</th>
              <th className="border-b border-border pt-2 pb-2 text-left font-normal text-muted-foreground">{d.factsHead[1]}</th>
            </tr>
          </thead>
          <tbody>
            {d.facts.map((f, i) => (
              <tr key={i}>
                <td className="border-b border-border py-[9px] pr-3 align-middle">{f.label}</td>
                <td className="border-b border-border py-[9px] align-middle">
                  <Marked text={f.value} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        d.facts.length > 0 && <Facts rows={d.facts} className={dense ? "py-1" : "pt-3 pb-4"} />
      )}
      {d.note && <p className="m-0 pt-1 text-sm text-muted-foreground">{d.note}</p>}
      {d.outcomes && d.outcomes.length > 0 && <Facts rows={d.outcomes} className="pt-1 pb-3" />}
    </>
  );
}

/**
 * The step chosen under the lanes (flow B): one row of three columns, what the
 * step is and its facts, what the guest reads, the staff tip (Team only).
 */
export function NodeDetailBar({ node, end, mark }: { node: FlowNode | null; end: FlowEnd | null; mark?: { id: string; title: string } }) {
  const bar = "grid grid-cols-[1.1fr_1fr_1fr] gap-6 border-t border-border pt-4";
  if (end)
    return (
      <section aria-label="The end chosen" className={bar}>
        <div className="flex min-w-0 flex-col gap-2">
          <span className="text-sm text-muted-foreground">End</span>
          <h3 className="m-0 text-base font-semibold">{end.label}</h3>
          <p className="m-0 text-sm text-muted-foreground">{/^\d+$/.test(end.count ?? "") ? `${end.count} cases ended here in the last 30 days.` : "No case has ended here in the last 30 days."}</p>
        </div>
      </section>
    );
  if (!node) return null;
  const d = node.detail;
  return (
    <section aria-label="The step chosen" className={bar}>
      <div className="flex min-w-0 flex-col gap-2">
        {/* The kicker and the title on one line, as the design draws them. */}
        <p className="m-0 flex flex-wrap items-baseline">
          <span className="text-sm text-muted-foreground">{d.kicker}</span>
          <span className="text-base font-semibold">{d.heading}</span>
        </p>
        {mark && <SuggestionLine mark={mark} />}
        <StepFacts d={d} dense />
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        {d.guestReads ? (
          <GuestReads title={d.guestReadsAfter ? "What the guest reads while waiting" : "What the guest reads"} text={d.guestReads} />
        ) : (
          <p className="m-0 text-sm text-muted-foreground">The guest does not see this step.</p>
        )}
        {d.guestReadsAfter && <GuestReads title="After the decision" text={d.guestReadsAfter} />}
      </div>
      <div className="flex min-w-0 flex-col">
        {d.staffTip ? (
          <div className={cn("flex flex-col gap-[6px] rounded-xl border border-border px-[14px] py-3 text-sm", TEAM_ONLY_SURFACE)}>
            <TeamOnly what="staff tip" className="h-auto gap-[6px]" />
            <span>{d.staffTip}</span>
          </div>
        ) : (
          <p className="m-0 text-sm text-muted-foreground">No staff tip for this step.</p>
        )}
      </div>
    </section>
  );
}
