import type { DayBlock, JobCard } from "@stayfix/contracts";
import { ChevronLeftIcon, ChevronRightIcon } from "@stayfix/ui/compound/icon";
import { Skeleton } from "@stayfix/ui/core/components/ui/skeleton";
import { cn } from "@stayfix/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { PageTitle, QuietButton, ROW } from "@/components/ui";
import { dayQuery, failed, jobsQuery } from "@/lib/api";
import { isoDate } from "@/lib/jobs";

export const Route = createFileRoute("/day")({ component: Day });

/** Today in `timeZone` (the person's shifts), else on the phone's clock: "2026-11-28". */
const todayIn = (timeZone: string | undefined) => (timeZone ? new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date()) : isoDate(new Date()));
const PHONE_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
/** Calendar arithmetic on "YYYY-MM-DD", free of any time zone. */
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

function Day() {
  const [offset, setOffset] = useState(0);
  const [zone, setZone] = useState<string>();
  const [base, setBase] = useState(() => todayIn(undefined));
  const date = addDays(base, offset);
  const { data: read, error } = useQuery(dayQuery(date));
  // Until the person's time zone is known, a day read on the phone's calendar is shown only if the two agree.
  const data = read && read.date === date && (zone !== undefined || read.timeZone === PHONE_ZONE) ? read : undefined;
  const { data: jobs } = useQuery(jobsQuery());
  useEffect(() => {
    if (!read?.timeZone || read.timeZone === zone) return;
    if (!zone) setBase(todayIn(read.timeZone));
    setZone(read.timeZone);
  }, [read?.timeZone, zone]);
  const title = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
  const move = (days: number) => setOffset((o) => o + days);
  const range = (b: DayBlock) => {
    const f = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: data?.timeZone });
    return `${f.format(new Date(b.start))}–${f.format(new Date(b.end))}`;
  };
  const jobOf = (b: DayBlock): JobCard | undefined => jobs?.jobs.find((j) => j.mine && (b.jobKey ? j.key === b.jobKey : !!b.caseId && j.case?.id === b.caseId));
  return (
    <div className="flex flex-col gap-6 px-4 pt-8 pb-8">
      <div className="flex items-center gap-2 px-2">
        <div className="min-w-0 flex-1">
          <PageTitle title="My day" line={data ? `${title} · ${data.line}` : title} />
        </div>
        <QuietButton size="sm" aria-label="The day before" onClick={() => move(-1)}>
          <ChevronLeftIcon />
        </QuietButton>
        <QuietButton size="sm" aria-label="The day after" onClick={() => move(1)}>
          <ChevronRightIcon />
        </QuietButton>
      </div>
      {error && !data && <p className="px-2 text-sm text-destructive">{failed(error, "Your day did not load.")}</p>}
      {!data && !error && <Skeleton className="h-40 rounded-2xl" />}
      {data && (
        <ol aria-label={`${title}, ${data.from} to ${data.to}`} className="m-0 flex list-none flex-col gap-2 p-0">
          {data.blocks.length === 0 && <li className="px-2 text-sm text-muted-foreground">Nothing planned.</li>}
          {data.blocks.map((b) => {
            const job = b.kind === "visit" ? jobOf(b) : undefined;
            const body = (
              <>
                <span className="w-28 shrink-0 text-sm text-muted-foreground tabular-nums">{range(b)}</span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={cn("text-base", b.kind === "visit" ? "font-medium" : "text-muted-foreground")}>{b.title ?? (b.kind === "break" ? "Break" : "Free")}</span>
                  {b.kind === "visit" && b.line && <span className="text-sm text-muted-foreground">{b.line}</span>}
                </span>
                {job && <ChevronRightIcon className="shrink-0 text-muted-foreground" />}
              </>
            );
            return (
              <li key={`${b.start}-${b.kind}`}>
                {job ? (
                  <Link to="/jobs/$key" params={{ key: job.key }} className={ROW}>
                    {body}
                  </Link>
                ) : (
                  <div className={cn("flex items-center gap-3 rounded-2xl px-4 py-3", b.kind === "visit" ? "border border-border" : "border border-dashed border-border")}>{body}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
