import type { ApartmentCalendar, CalendarItem, CalendarItemDetail, CalendarStay } from "@stayfix/contracts";
import { BroomIcon, CalendarIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, KeyIcon, RepairIcon, StopIcon, UsersIcon } from "@stayfix/ui/compound/icon";
import { cn } from "@stayfix/ui/lib/utils";
import type { CSSProperties, ReactNode } from "react";

import { ICON_16 } from "@/components/case-group/ui";
import { FOCUS_RING } from "@/components/shell/buttons";
import { Status } from "@/components/shell/status";

import { Btn, Person } from "./detail-ui";

/**
 * The apartment's calendar: five weeks by night or one week by the
 * hour. A stay is a bar from the afternoon it starts to the morning it ends; blocked days are hatched;
 * visits, jobs' due times, checks and maintenance are chips on their day. Clicking one opens what it
 * is (its popover says where it leads).
 */

// ---- Days as local dates (YYYY-MM-DD), counted in whole days. ----
const DAY = 86_400_000;
const toMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
const addDays = (d: string, n: number) => new Date(toMs(d) + n * DAY).toISOString().slice(0, 10);
const diffDays = (a: string, b: string) => Math.round((toMs(a) - toMs(b)) / DAY);
const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(new Date(toMs(d)));
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "16 Nov – 20 Dec 2026". */
export const monthTitle = (from: string, weeks: number) => `${fmt(from, { day: "numeric", month: "short" })} – ${fmt(addDays(from, weeks * 7 - 1), { day: "numeric", month: "short" })} ${fmt(addDays(from, weeks * 7 - 1), { year: "numeric" })}`;
/** "Mon 23 – Sun 29 Nov 2026". */
export const weekTitle = (monday: string) => `Mon ${fmt(monday, { day: "numeric" })} – Sun ${fmt(addDays(monday, 6), { day: "numeric", month: "short", year: "numeric" })}`;

const KIND_ICON = { visit: CalendarIcon, job: BroomIcon, check: KeyIcon, maintenance: RepairIcon } as const;
const HATCH = "[background:repeating-linear-gradient(135deg,transparent_0_8px,var(--color-border)_8px_9px)]";

/** Stays (and, in the month, blocked days) as bars on a week's 14 half-days: from the second half of the first night's day. */
function Bars({ start, stays, blocks, onStay }: { start: string; stays: CalendarStay[]; blocks: ApartmentCalendar["blocks"]; onStay?: (s: CalendarStay) => void }) {
  const out: ReactNode[] = [];
  for (const s of stays) {
    const a0 = diffDays(s.checkIn, start);
    const b0 = diffDays(s.checkOut, start);
    if (a0 > 6 || b0 < 0) continue;
    const a = a0 < 0 ? 1 : 2 * a0 + 2;
    const b = b0 > 6 ? 15 : 2 * b0 + 2;
    const first = a0 >= 0;
    out.push(
      <button
        key={s.reservationCode}
        type="button"
        onClick={onStay ? () => onStay(s) : undefined}
        title={[s.label, s.when, s.state === "here" ? "Here now" : s.state === "left" ? "Left" : "Coming"].filter(Boolean).join(" · ")}
        style={{ gridColumn: `${a} / ${b}`, gridRow: 1 }}
        className={cn(
          "mx-[2px] flex h-7 cursor-pointer items-center gap-[6px] overflow-hidden rounded-lg px-2 text-sm font-medium whitespace-nowrap",
          s.state === "here" && "bg-foreground text-background hover:bg-foreground/85",
          s.state === "coming" && "border border-input bg-muted text-foreground hover:border-foreground",
          s.state === "left" && "border border-border text-muted-foreground hover:bg-muted",
          a0 < 0 && "ml-0 rounded-l-none",
          b0 > 6 && "mr-0 rounded-r-none",
          FOCUS_RING,
        )}
      >
        {s.state === "here" && <UsersIcon aria-hidden="true" style={ICON_16} />}
        {first ? s.label : s.name}
      </button>,
    );
  }
  for (const k of blocks) {
    const a0 = diffDays(k.from, start);
    const b0 = diffDays(k.to, start);
    if (a0 > 6 || b0 < 0) continue;
    out.push(
      <button
        key={k.id}
        type="button"
        style={{ gridColumn: `${2 * Math.max(a0, 0) + 1} / ${2 * Math.min(b0, 6) + 3}`, gridRow: 1 }}
        className={cn("mx-[2px] flex h-7 cursor-pointer items-center gap-[6px] overflow-hidden rounded-lg border border-input bg-background px-2 text-sm font-medium whitespace-nowrap hover:bg-muted", FOCUS_RING)}
      >
        <StopIcon aria-hidden="true" style={ICON_16} /> Blocked · {k.reason}
      </button>,
    );
  }
  return <>{out}</>;
}

/** What a calendar item opens: its facts and the two ways on. */
export function CalendarPopover({ d, style, className }: { d: CalendarItemDetail; style?: CSSProperties; className?: string }) {
  return (
    <span role="dialog" aria-label={d.title} style={style} className={cn("z-[3] grid w-[340px] cursor-default gap-2 rounded-[20px] border border-border bg-card p-4 text-left whitespace-normal text-foreground shadow-md", className)}>
      <span className="flex items-center gap-2">
        <b className="flex-1 text-base font-semibold">{d.title}</b>
        <Status tone={d.status.tone} size="compact">
          {d.status.word}
        </Status>
      </span>
      <span className="grid items-baseline gap-x-4 gap-y-2" style={{ gridTemplateColumns: "72px 1fr" }}>
        <span className="text-muted-foreground">When</span>
        <span>{d.when}</span>
        {d.who && (
          <>
            <span className="text-muted-foreground">Who</span>
            <Person name={d.who.person.name} line={d.who.team} />
          </>
        )}
        {d.case && (
          <>
            <span className="text-muted-foreground">Case</span>
            <span>{d.case}</span>
          </>
        )}
        {d.entry && (
          <>
            <span className="text-muted-foreground">Entry</span>
            <span>{d.entry}</span>
          </>
        )}
      </span>
      <span className="mt-1 flex gap-2">
        {d.actions.map((a) => (
          <Btn key={a.label} size="sm">
            {a.label}
          </Btn>
        ))}
      </span>
    </span>
  );
}

function Chip({ item, open }: { item: CalendarItem; open: boolean }) {
  const I = item.done ? CheckIcon : KIND_ICON[item.kind];
  return (
    <button
      type="button"
      aria-expanded={item.detail ? open : undefined}
      className={cn(
        "relative flex h-7 cursor-pointer items-center gap-[6px] overflow-hidden rounded-lg border border-input px-[6px] text-sm whitespace-nowrap hover:bg-muted",
        item.done && "text-muted-foreground line-through decoration-border",
        item.needsYou && "bg-tint text-primary",
        open && "overflow-visible border-foreground",
        FOCUS_RING,
      )}
    >
      <I aria-hidden="true" style={ICON_16} className={item.needsYou ? "text-primary" : "text-muted-foreground"} />
      <span className={cn("tabular-nums", item.needsYou ? "text-primary" : "text-muted-foreground")}>{item.time}</span> {item.label}
      {open && item.detail && <CalendarPopover d={item.detail} className="absolute top-9 -left-2" />}
    </button>
  );
}

/** Five weeks by night, Monday first. `openItem`: the item whose popover is open. */
export function MonthCalendar({ cal, openItem }: { cal: ApartmentCalendar; openItem?: string | null }) {
  const weeks = Array.from({ length: cal.weeks }, (_, w) => addDays(cal.from, 7 * w));
  return (
    <>
      <div className="grid grid-cols-7 border-b border-border">
        {DOW.map((d) => (
          <div key={d} className="px-3 py-2 text-muted-foreground">
            {d}
          </div>
        ))}
      </div>
      {weeks.map((start) => {
        const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
        const blocked = (d: string) => cal.blocks.some((b) => d >= b.from && d <= b.to);
        return (
          <div key={start} className="relative border-b border-border last:border-b-0">
            <div className="pointer-events-none absolute inset-0 grid grid-cols-7">
              {days.map((d) => (
                <div key={d} className={cn("border-r border-border last:border-r-0", d === cal.today && "bg-muted/60", blocked(d) && HATCH)} />
              ))}
            </div>
            <div className="relative grid grid-cols-7 pt-2">
              {days.map((d) => {
                const n = Number(d.slice(8));
                const label = d === cal.from || n === 1 ? fmt(d, { day: "numeric", month: "short" }) : String(n);
                return (
                  <div key={d} className={cn("px-3 tabular-nums", d < cal.today && "text-muted-foreground")}>
                    {d === cal.today ? (
                      <>
                        <b className="inline-grid h-6 min-w-6 place-items-center rounded-lg bg-foreground px-[6px] font-semibold text-background">{n}</b> <span className="text-muted-foreground">Today</span>
                      </>
                    ) : (
                      label
                    )}
                  </div>
                );
              })}
            </div>
            <div className="relative mt-1 grid h-8 grid-cols-14 items-center">
              <Bars start={start} stays={cal.stays} blocks={cal.blocks} />
            </div>
            <div className="relative grid min-h-16 grid-cols-7 pt-1 pb-2">
              {days.map((d) => (
                <div key={d} className="grid content-start gap-1 px-[6px]">
                  {cal.items
                    .filter((i) => i.day === d && i.time)
                    .sort((a, b) => a.time!.localeCompare(b.time!))
                    .map((i) => (
                      <Chip key={i.id} item={i} open={openItem === i.id} />
                    ))}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </>
  );
}

/** The day's check-outs and check-ins at their local time ("↗ 11:00 Michael out", "↘ 15:00 Carlos in"), check-outs first. */
function turnovers(stays: CalendarStay[], day: string): { key: string; time: string; name: string; out: boolean }[] {
  const first = (n: string) => n.split(" ")[0] ?? n;
  return [
    ...stays.filter((s) => s.checkOut === day && s.outTime).map((s) => ({ key: `${s.reservationCode}-out`, time: s.outTime!, name: first(s.name), out: true })),
    ...stays.filter((s) => s.checkIn === day && s.inTime).map((s) => ({ key: `${s.reservationCode}-in`, time: s.inTime!, name: first(s.name), out: false })),
  ];
}

const HOUR_PX = 48;
const FIRST_HOUR = 8;
const hourOf = (t: string) => Number(t.slice(0, 2)) + Number(t.slice(3)) / 60;

/** One week by the hour, 08:00 to 20:00: the stays on top, each slot where it falls, a line at now. */
export function WeekCalendar({ cal }: { cal: ApartmentCalendar }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(cal.weekOf, i));
  return (
    <div className="grid grid-cols-[56px_repeat(7,1fr)]">
      <div className="border-b border-border p-2" />
      {days.map((d, i) => (
        <div key={d} className={cn("border-b border-l border-border px-3 py-2", d === cal.today && "bg-muted/60")}>
          <b className="font-semibold">
            {DOW[i]} {Number(d.slice(8))}
          </b>{" "}
          <span className="text-muted-foreground">{d === cal.today ? "Today" : fmt(d, { month: "short" })}</span>
        </div>
      ))}
      <div className="border-b border-border p-2 text-muted-foreground">Stays</div>
      <div className="col-[2/-1] grid h-10 grid-cols-14 items-center border-b border-l border-border">
        <Bars start={cal.weekOf} stays={cal.stays} blocks={[]} />
      </div>
      <div className="relative col-[1/-1] grid grid-cols-[56px_repeat(7,1fr)]">
        <div className="relative">
          {Array.from({ length: 12 }, (_, k) => (
            <div key={k} className="h-12 -translate-y-[10px] px-2 text-muted-foreground tabular-nums">
              {k === 0 ? "" : `${String(FIRST_HOUR + k).padStart(2, "0")}:00`}
            </div>
          ))}
        </div>
        {days.map((d) => {
          const slotted = cal.items.filter((i) => i.day === d && i.slot);
          const outs = turnovers(cal.stays, d);
          // A check-in or check-out that would cover a slot stands just under it; its words keep its time.
          const at = (t: string) => slotted.reduce((h, i) => (hourOf(i.slot!.start) < h + 0.5 && hourOf(i.slot!.end) > h ? hourOf(i.slot!.end) : h), hourOf(t));
          return (
          <div
            key={d}
            className={cn("relative h-[576px] border-l border-border [background-image:repeating-linear-gradient(to_bottom,transparent_0_47px,var(--color-border)_47px_48px)]", d === cal.today && "bg-muted/60")}
          >
            {outs.map((t) => (
              <span
                key={t.key}
                title={`${t.time} ${t.name} ${t.out ? "out" : "in"}`}
                style={{ top: Math.min(Math.max(at(t.time) - FIRST_HOUR, 0), 11.5) * HOUR_PX }}
                className="absolute right-1 left-1 z-[1] flex h-6 items-center gap-1 overflow-hidden rounded-md bg-muted px-2 text-sm whitespace-nowrap"
              >
                <span aria-hidden="true">{t.out ? "↗" : "↘"}</span>
                <span className="tabular-nums">{t.time}</span> {t.name} {t.out ? "out" : "in"}
              </span>
            ))}
            {slotted.map((i) => {
                const s = hourOf(i.slot!.start);
                const e = hourOf(i.slot!.end);
                return (
                  <button
                    key={i.id}
                    type="button"
                    style={{ top: (s - FIRST_HOUR) * HOUR_PX + 2, height: (e - s) * HOUR_PX - 4 }}
                    className={cn(
                      "absolute right-1 left-1 grid cursor-pointer content-start overflow-hidden rounded-lg border px-2 py-1 text-left text-sm hover:bg-muted",
                      i.done ? "border-border bg-background text-muted-foreground" : "border-input bg-background",
                      FOCUS_RING,
                    )}
                  >
                    <b className={cn("leading-[1.3]", i.done ? "font-normal" : "font-medium")}>
                      {i.slot!.start} {i.weekLabel}
                    </b>
                    {i.weekLine && <span className="text-muted-foreground">{i.weekLine}</span>}
                  </button>
                );
              })}
            {d === cal.today && (
              <div aria-label={`Now ${cal.nowTime}`} className="absolute right-0 left-0 z-[2] h-[2px] bg-foreground before:absolute before:-top-[3px] before:-left-1 before:size-2 before:rounded-full before:bg-foreground" style={{ top: (hourOf(cal.nowTime) - FIRST_HOUR) * HOUR_PX }} />
            )}
          </div>
          );
        })}
      </div>
    </div>
  );
}

/** The Calendar tab: the bar (dates, earlier / later, Today, Week / Month), the view, the note. */
export function CalendarTab({ cal, view, onView, openItem }: { cal: ApartmentCalendar; view: "month" | "week"; onView: (v: "month" | "week") => void; openItem?: string | null }) {
  return (
    <section aria-label="Calendar" className="grid content-start gap-3">
      <div className="overflow-hidden rounded-[20px] border border-border">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <span className="mr-2 text-base font-semibold">{view === "week" ? weekTitle(cal.weekOf) : monthTitle(cal.from, cal.weeks)}</span>
          <Btn size="sm" icon aria-label="Earlier">
            <ChevronLeftIcon aria-hidden="true" style={ICON_16} />
          </Btn>
          <Btn size="sm" icon aria-label="Later">
            <ChevronRightIcon aria-hidden="true" style={ICON_16} />
          </Btn>
          <Btn size="sm">Today</Btn>
          <span className="flex-1" />
          <div role="tablist" aria-label="View" className="inline-flex h-9 overflow-hidden rounded-lg border border-input">
            {(["week", "month"] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => onView(v)}
                className={cn("cursor-pointer px-3 text-sm font-medium hover:bg-muted aria-selected:bg-muted aria-selected:font-semibold", FOCUS_RING)}
              >
                {v === "week" ? "Week" : "Month"}
              </button>
            ))}
          </div>
        </div>
        {view === "week" ? <WeekCalendar cal={cal} /> : <MonthCalendar cal={cal} openItem={openItem} />}
      </div>
      <p className="m-0 text-muted-foreground">
        A stay is drawn by night: from the afternoon it starts to the morning it ends. Click anything to open it: a stay opens its group on Cases, a job or a visit opens it on the Board.
      </p>
    </section>
  );
}
