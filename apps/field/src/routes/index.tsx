import type { JobCard } from "@stayfix/contracts";
import { ChevronRightIcon } from "@stayfix/ui/compound/icon";
import { Skeleton } from "@stayfix/ui/core/components/ui/skeleton";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import { JobStatus, PageTitle, ROW, Status } from "@/components/ui";
import { jobsQuery } from "@/lib/api";
import { isoDate, plannedLine, split, waitLine, whenOf, type When } from "@/lib/jobs";
import { isExternal, useMe } from "@/lib/session";

export const Route = createFileRoute("/")({ component: Jobs });

const DEPARTMENT_WORD: Record<string, string> = { housekeeping: "Cleaning", maintenance: "Repair" };

function Jobs() {
  const who = useMe()!;
  const { data, error } = useQuery({ ...jobsQuery(), refetchInterval: 60_000 });
  const { mine, takeable } = data ? split(data.jobs) : { mine: [], takeable: [] };
  return (
    <div className="flex flex-col gap-8 px-4 pt-8 pb-8">
      <div className="px-2">
        <PageTitle title="Jobs" line={[who.name, who.team ?? who.type].join(" · ")} />
      </div>
      {error && !data && <p className="px-2 text-sm text-destructive">Can't reach the server. Trying again…</p>}
      {!data && !error && (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-20 rounded-2xl" />
          <Skeleton className="h-20 rounded-2xl" />
        </div>
      )}
      {data && (
        <>
          <Mine jobs={mine} />
          {!(isExternal(who) && takeable.length === 0) && <List title="Your team can take" empty="Nothing for your team to take." jobs={takeable} />}
        </>
      )}
    </div>
  );
}

const WHEN_TITLE: Record<When, string> = { overdue: "Overdue", today: "Today", later: "Coming up" };

/** My open jobs by when they are due: overdue, today (or no day yet), coming up; in the list's order within each. */
function Mine({ jobs }: { jobs: JobCard[] }) {
  const today = isoDate(new Date());
  const groups = (["overdue", "today", "later"] as const).map((w) => ({ w, jobs: jobs.filter((j) => whenOf(j, today) === w) })).filter((g) => g.jobs.length > 0);
  return (
    <section className="flex flex-col gap-4">
      <h2 className="px-2 text-base font-semibold">
        Yours <span className="font-normal text-muted-foreground">{jobs.length}</span>
      </h2>
      {jobs.length === 0 && <p className="px-2 text-sm text-muted-foreground">Nothing of yours is open.</p>}
      {groups.map((g) => (
        <div key={g.w} className="flex flex-col gap-2">
          <h3 className="px-2 text-sm font-medium text-muted-foreground">
            {WHEN_TITLE[g.w]} <span className="font-normal">{g.jobs.length}</span>
          </h3>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {g.jobs.map((j) => (
              <li key={j.id}>
                <JobRow job={j} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function List({ title, empty, jobs }: { title: string; empty: string; jobs: JobCard[] }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="px-2 text-base font-semibold">
        {title} <span className="font-normal text-muted-foreground">{jobs.length}</span>
      </h2>
      {jobs.length === 0 ? (
        <p className="px-2 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {jobs.map((j) => (
            <li key={j.id}>
              <JobRow job={j} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function JobRow({ job }: { job: JobCard }) {
  const line = waitLine(job);
  const when = plannedLine(job);
  return (
    <Link to="/jobs/$key" params={{ key: job.key }} className={ROW}>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm text-muted-foreground">
          {[DEPARTMENT_WORD[job.department ?? ""], job.place.label, job.place.city].filter(Boolean).join(" · ")}
        </span>
        <span className="text-base font-medium">{job.title}</span>
        <span className="flex flex-wrap items-center gap-2">
          <JobStatus status={job.status} late={job.facts.late} phase={job.phase} />
          {job.facts.guestWaitingSince && <Status tone="attention">Guest waiting</Status>}
          {when && <span className="text-sm text-muted-foreground">{when}</span>}
          {line && !job.phase && <span className="text-sm text-muted-foreground">{line}</span>}
        </span>
      </div>
      <ChevronRightIcon className="shrink-0 text-muted-foreground" />
    </Link>
  );
}
