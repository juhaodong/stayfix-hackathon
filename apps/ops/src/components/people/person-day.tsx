import type { DayBlock, PersonDay as PersonDayData, PersonView } from "@stayfix/contracts";
import { cn } from "@stayfix/ui/lib/utils";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { QuietButton } from "@/components/shell/buttons";
import { Status } from "@/components/shell/status";
import { api } from "@/lib/api";
import { Failed, Loading, RefPage } from "@/routes/-ref/ref-page";

/**
 * A person's day: their working hours as a column, the visits booked
 * (where the key may be used, written on the visit), the free hours Fixie offers guests, a break; the
 * visit of the case the viewer comes from drawn chosen. Read only, from `GET /people/:id/day`.
 * Measurements are the design's.
 */
export const personDayQuery = (id: string, date: string) => queryOptions({ queryKey: ["people", id, "day", date], queryFn: () => api<PersonDayData>(`/people/${id}/day?date=${date}`) });
/** GET /people/:id: any colleague's profile; `mayReadDay` says whether their day is the viewer's to read. */
export const personQuery = (id: string) => queryOptions({ queryKey: ["people", id], queryFn: () => api<PersonView>(`/people/${id}`) });

const HOUR = 52;
const STATUS: Record<NonNullable<DayBlock["status"]>, { word: string; tone: "open" | "hold" }> = {
  booked: { word: "Booked", tone: "open" },
  before_arrival: { word: "Before arrival", tone: "open" },
  nobody_in: { word: "Nobody in", tone: "hold" },
};

const minutesOf = (hhmm: string) => +hhmm.slice(0, 2) * 60 + +hhmm.slice(3, 5);
/** Minutes past midnight in the day's zone. */
const localMinutes = (iso: string, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const n = (t: string) => +(parts.find((p) => p.type === t)?.value ?? 0);
  return n("hour") * 60 + n("minute");
};

export function PersonDayPage({ personId, date }: { personId: string; date: string }) {
  const navigate = useNavigate();
  // The profile first: the day (it names guests) is asked only when the viewer may read it.
  const who = useQuery(personQuery(personId));
  const q = useQuery({ ...personDayQuery(personId, date), enabled: who.data?.mayReadDay === true });
  const d = q.data;
  const back = { label: d?.team.name ?? who.data?.teams[0]?.name ?? "Teams", onClick: () => void navigate({ to: "/teams" }) };
  if (who.isPending)
    return (
      <RefPage title="A person" back={back}>
        <Loading label="Loading the person" />
      </RefPage>
    );
  if (who.error || !who.data)
    return (
      <RefPage title="A person" back={back}>
        <Failed title="This person did not load" error={who.error ?? new Error("No person")} retry={() => void who.refetch()} />
      </RefPage>
    );
  const p = who.data;
  if (!p.mayReadDay)
    return (
      <RefPage title={p.name} back={back} compact wrap about={[p.teams.map((t) => (t.lead ? `${t.name} (lead)` : t.name)).join(", "), p.hours, p.onDuty ? "On duty now" : "Not on duty now"].filter(Boolean).join(" · ")}>
        <p className="m-0 text-sm text-muted-foreground">Their day is for their team and its leads.</p>
      </RefPage>
    );
  if (q.isPending)
    return (
      <RefPage title="A day" back={back}>
        <Loading label="Loading the day" />
      </RefPage>
    );
  if (q.error || !d)
    return (
      <RefPage title="A day" back={back}>
        <Failed title="The day did not load" error={q.error ?? new Error("No day")} retry={() => void q.refetch()} />
      </RefPage>
    );
  const day = new Date(`${d.date}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
  const move = (days: number) => {
    const next = new Date(`${d.date}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + days);
    void navigate({ to: "/people/$personId", params: { personId }, search: { date: next.toISOString().slice(0, 10) } });
  };
  return (
    <RefPage
      title={d.person.name}
      back={back}
      compact
      wrap
      about={d.line}
      aside={
        <span className="ml-auto flex items-center gap-3">
          <QuietButton size="sm" aria-label="The day before" className="w-9 px-0" onClick={() => move(-1)}>
            ‹
          </QuietButton>
          <span className="text-sm font-semibold">{day}</span>
          <QuietButton size="sm" aria-label="The day after" className="w-9 px-0" onClick={() => move(1)}>
            ›
          </QuietButton>
        </span>
      }
    >
      <DayColumn day={d} />
    </RefPage>
  );
}

/** The hours down the left, the day's blocks placed on them. */
export function DayColumn({ day }: { day: PersonDayData }) {
  const from = minutesOf(day.from);
  const to = minutesOf(day.to);
  const hours = Array.from({ length: (to - from) / 60 + 1 }, (_, i) => from + i * 60);
  const y = (min: number) => ((min - from) / 60) * HOUR;
  return (
    <div className="relative grid grid-cols-[56px_minmax(0,1fr)] pt-2">
      <div>
        {hours.map((h, i) => (
          <div key={h} className="border-t border-border pt-[2px] text-[12px] text-muted-foreground tabular-nums" style={{ height: i === hours.length - 1 ? 24 : HOUR }}>
            {`${String(Math.floor(h / 60)).padStart(2, "0")}:00`}
          </div>
        ))}
      </div>
      <ol aria-label={`${day.person.name}'s day`} className="relative m-0 list-none p-0">
        {day.blocks.map((b) => {
          const top = y(localMinutes(b.start, day.timeZone)) + 4;
          const height = y(localMinutes(b.end, day.timeZone)) - y(localMinutes(b.start, day.timeZone)) - 8;
          const s = b.status ? STATUS[b.status] : null;
          return (
            <li
              key={b.start}
              className={cn(
                "absolute right-2 left-2 flex flex-col gap-[2px] overflow-hidden rounded-xl border px-[10px] py-[6px] text-sm",
                b.kind === "visit" ? "border-border bg-background" : "border-dashed border-border bg-transparent text-muted-foreground",
                b.current && "border-foreground bg-muted",
              )}
              style={{ top, height }}
            >
              {b.kind === "visit" ? (
                <>
                  <span className="flex justify-between gap-2">
                    <b className="font-semibold">{b.title}</b>
                    {s && <Status tone={s.tone} size="sm">{s.word}</Status>}
                  </span>
                  {b.line && <span className="text-muted-foreground">{b.line}</span>}
                </>
              ) : (
                b.line
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
