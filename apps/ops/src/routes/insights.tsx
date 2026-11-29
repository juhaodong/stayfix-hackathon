import type { Insights as InsightsView } from "@stayfix/contracts";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { FOCUS_RING } from "@/components/shell/buttons";
import { GROUP_TITLE } from "@/components/shell/rows";
import { formatCents, TEAM_LABEL } from "@/lib/format";
import { insightsQuery } from "@/lib/queries-docs";

import { Failed, Loading, RefPage } from "./-ref/ref-page";

export const Route = createFileRoute("/insights")({ component: Insights });

/** "12 s", "1 min 40 s", "12 min", "3 h 20 min", "2 d 4 h". */
function duration(s: number | null): string {
  if (s === null) return "–";
  if (s < 60) return `${Math.round(s)} s`;
  if (s < 600) return Math.round(s % 60) ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.floor(s / 60)} min`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

const share = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : null);
const euros = (cents: number) => formatCents(cents).replace(/\.00$/, "");

/** How the last 30 days went: what Fixie solved alone, how fast people answered and fixed, refunds, where problems repeat, late jobs. */
function Insights() {
  const { data, error, isPending, refetch } = useQuery(insightsQuery);
  return (
    <RefPage title="Insights" about={data ? `The last ${data.days} days, read from what happened in every case.` : "The last 30 days, read from what happened in every case."}>
      {isPending ? <Loading label="Loading the insights" /> : error ? <Failed title="The insights did not load" error={error} retry={() => void refetch()} /> : <Body v={data} />}
    </RefPage>
  );
}

function Body({ v }: { v: InsightsView }) {
  const solved = share(v.fixieResolved.byFixie, v.fixieResolved.closed);
  return (
    <div className="flex flex-col gap-8">
      <section aria-label="Fixie resolved without a person" className="flex flex-col gap-1">
        <h3 className={GROUP_TITLE}>Fixie resolved without a person</h3>
        <p className="m-0 text-5xl leading-tight font-semibold tracking-[-0.02em]">{solved === null ? "–" : `${solved}%`}</p>
        <p className="m-0 text-base text-muted-foreground">
          {v.fixieResolved.closed ? `${v.fixieResolved.byFixie} of ${v.fixieResolved.closed} guest cases closed were never handed over.` : "No guest case was closed in this time."}
        </p>
        <dl aria-label="Guest cases" className="m-0 mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <Count label="Opened" value={v.cases.opened} />
          <Count label="Still open now" value={v.cases.open} />
          <Count label="Closed" value={v.cases.closed} />
        </dl>
      </section>

      <div className="grid gap-4 @container md:grid-cols-3">
        <Tile label="First response">
          <Figure value={duration(v.firstResponse.fixie.medianS)} line={`Fixie's median answer, ${v.firstResponse.fixie.count} times`} />
          <Figure value={duration(v.firstResponse.colleague.medianS)} line={v.firstResponse.colleague.count ? `until a colleague takes a handed-over case, ${v.firstResponse.colleague.count} cases` : "No case was handed over"} />
        </Tile>
        <Tile label="Report to fixed">
          <Figure value={duration(v.fixTime.medianS)} line={`median over ${v.fixTime.count} ${v.fixTime.count === 1 ? "case" : "cases"} a person worked on`} />
          {v.fixTime.byProblem.length > 0 && (
            <dl className="m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm">
              {v.fixTime.byProblem.map((p) => (
                <div key={p.playbookId} className="contents">
                  <dt className="truncate text-muted-foreground" title={`${p.problem}: ${p.count} ${p.count === 1 ? "case" : "cases"}`}>
                    {p.problem}
                  </dt>
                  <dd className="m-0 text-right tabular-nums">{duration(p.medianS)}</dd>
                </div>
              ))}
            </dl>
          )}
        </Tile>
        <Tile label="Refunds">
          <Figure value={euros(v.refunds.totalCents)} line={v.refunds.count === 1 ? "1 refund given" : `${v.refunds.count} refunds given`} />
          <dl className="m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Decided by the team</dt>
            <dd className="m-0 text-right tabular-nums">
              {v.refunds.team.count} · {euros(v.refunds.team.totalCents)}
            </dd>
            <dt className="text-muted-foreground">Escalated to a lead</dt>
            <dd className="m-0 text-right tabular-nums">
              {v.refunds.lead.count} · {euros(v.refunds.lead.totalCents)}
            </dd>
          </dl>
        </Tile>
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <section className="flex flex-col gap-3">
          <h3 className={GROUP_TITLE}>Where problems repeat</h3>
          <p className="m-0 -mt-2 text-sm text-muted-foreground">Apartments with the same problem twice or more. A row opens the apartment.</p>
          {v.clusters.length ? (
            <Bars
              rows={v.clusters.map((c) => ({
                key: `${c.unitCode}-${c.playbookId}`,
                label: (
                  <>
                    <span className="font-medium">{c.unitCode}</span> <span className="text-muted-foreground">· {c.problem}</span>
                  </>
                ),
                title: `${c.unitName} (${c.unitCode}): ${c.problem}, ${c.cases} cases`,
                value: c.cases,
                to: c.unitCode,
              }))}
            />
          ) : (
            <p className="m-0 text-base text-muted-foreground">No apartment had the same problem twice.</p>
          )}
        </section>
        <section className="flex flex-col gap-3">
          <h3 className={GROUP_TITLE}>Late jobs by team</h3>
          <p className="m-0 -mt-2 text-sm text-muted-foreground">{v.lateJobs.total === 1 ? "1 job went" : `${v.lateJobs.total} jobs went`} past their due or arrival time. Answers to waiting guests are under First response.</p>
          {v.lateJobs.byTeam.length ? (
            <Bars rows={v.lateJobs.byTeam.map((t) => ({ key: t.team, label: TEAM_LABEL[t.team], title: `${TEAM_LABEL[t.team]}: ${t.count} late`, value: t.count }))} />
          ) : (
            <p className="m-0 text-base text-muted-foreground">No job was late.</p>
          )}
        </section>
      </div>
    </div>
  );
}

function Count({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="m-0 text-base font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function Tile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="flex flex-col gap-4 rounded-2xl border border-border p-5">
      <h3 className={GROUP_TITLE}>{label}</h3>
      {children}
    </section>
  );
}

function Figure({ value, line }: { value: string; line: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-2xl font-semibold tracking-[-0.01em]">{value}</span>
      <span className="text-sm text-muted-foreground">{line}</span>
    </div>
  );
}

type Bar = { key: string; label: ReactNode; title: string; value: number; to?: string };

/** One series as horizontal bars from one baseline, the value at each tip; a row with `to` opens that apartment. */
function Bars({ rows }: { rows: Bar[] }) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {rows.map((r) => {
        const inner = (
          <>
            <span className="min-w-0 truncate text-sm">{r.label}</span>
            <span className="flex min-w-0 items-center gap-2">
              <span aria-hidden="true" className="h-4 rounded-r-[4px] bg-chart-1" style={{ width: `${(r.value / max) * 100}%`, minWidth: 4 }} />
              <span className="shrink-0 text-sm tabular-nums">{r.value}</span>
            </span>
          </>
        );
        const row = "grid min-h-10 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-3 rounded-lg px-2";
        return (
          <li key={r.key} title={r.title}>
            {r.to ? (
              <Link to="/apartments/$code" params={{ code: r.to }} aria-label={r.title} data-row-opens="" className={cn(row, "cursor-pointer hover:bg-muted/60", FOCUS_RING)}>
                {inner}
              </Link>
            ) : (
              <div className={cn(row, "hover:bg-muted/60")}>{inner}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
