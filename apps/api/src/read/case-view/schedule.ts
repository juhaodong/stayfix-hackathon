/** An apartment's schedule (`CaseApartment.schedule`): its next days, day by day. Pure; every sentence is here. */
import type * as C from "@stayfix/contracts";
import { NOBODY_YET, OPEN_TICKET_STATUSES, holdLabel, jobPhase, partArrivesLine, scheduledIso } from "@stayfix/contracts";

export type ScheduleStay = { guest: string; guests: number; checkInAt: Date; checkOutAt: Date };
export type ScheduleJob = {
  key: string;
  title: string;
  caseId: string | null;
  department: C.PlanDepartment;
  assignee: string | null;
  status: C.TicketStatus;
  eta: Date | null;
  scheduledDate: string | null;
  scheduledTime: string | null;
  dueAt: Date | null;
  hold: C.Hold | null;
  visitEndedAt: Date | null;
  owner: { name: string; amountEur: number } | null;
};

const DAYS = 7;
const DAY_MS = 86_400_000;

const dayKey = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const hhmm = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
const plus = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

function dayLabel(date: string, today: string): string {
  if (date === "overdue") return "Overdue";
  if (date === "undated") return "No date yet";
  if (date === today) return "Today";
  if (date === plus(today, 1)) return "Tomorrow";
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${date}T12:00:00Z`));
}

type Placed = { date: string; at: Date | null; item: Omit<C.ScheduleItem, "count"> };

function jobItems(j: ScheduleJob, now: Date, timeZone: string, today: string, last: string): Placed[] {
  const phase = jobPhase(
    { status: j.status, assignee: j.assignee, department: j.department, eta: j.eta?.toISOString() ?? null, scheduledDate: j.scheduledDate, scheduledTime: j.scheduledTime, hold: j.hold, ownerPending: !!j.owner, visitEndedAt: j.visitEndedAt?.toISOString() ?? null },
    now,
    timeZone,
  );
  const base = { title: j.title, phase, ticketKey: j.key, caseId: j.caseId };
  const out: Placed[] = [];
  if (j.status === "blocked") {
    const until = j.hold?.kind === "part" ? j.hold.arrives : null;
    const why = j.hold?.kind === "part" ? (until ? partArrivesLine(until, now, timeZone) : `Waits for a part: ${j.hold.part}`) : j.hold?.kind === "other" ? `On hold: ${j.hold.text}` : j.owner ? `Waits for ${j.owner.name}'s OK` : holdLabel(j.hold, now, timeZone);
    out.push({ date: until && until >= today && until <= last ? until : today, at: null, item: { ...base, kind: "hold", time: null, line: [j.assignee, why === phase.label ? null : why].filter(Boolean).join(" · ") || null } });
  } else {
    const at = j.eta ?? (j.scheduledDate ? new Date(scheduledIso(j.scheduledDate, j.scheduledTime, timeZone)) : null) ?? j.dueAt;
    const kind: C.ScheduleItem["kind"] = j.department === "housekeeping" ? "cleaning" : j.eta && j.assignee ? "visit" : "repair";
    const date = !at ? "undated" : dayKey(at, timeZone) < today ? "overdue" : dayKey(at, timeZone);
    const dayOnly = !j.eta && !!j.scheduledDate && !j.scheduledTime;
    out.push({ date, at, item: { ...base, kind, time: at && !dayOnly ? hhmm(at, timeZone) : null, line: [...new Set([j.assignee ?? NOBODY_YET, phase.label])].join(" · ") } });
  }
  if (j.owner) out.push({ date: today, at: null, item: { ...base, kind: "decision", time: null, title: `${j.owner.name}'s OK on €${j.owner.amountEur.toLocaleString("en-GB")}`, line: j.title } });
  return out;
}

/**
 * The apartment's next 7 days and anything overdue: arrivals and departures, cleanings, repairs and
 * visits with their time and who, holds with what they wait for and until when, the owner's pending
 * OKs. Identical lines on one day are one line with a count; a day is in time order.
 */
export function scheduleOf(input: { stays: ScheduleStay[]; jobs: ScheduleJob[] }, now: Date, timeZone: string): C.ScheduleDay[] {
  const today = dayKey(now, timeZone);
  const last = plus(today, DAYS - 1);
  const placed: Placed[] = [];
  for (const s of input.stays) {
    const guests = `${s.guests} ${s.guests === 1 ? "guest" : "guests"}`;
    const inDay = dayKey(s.checkInAt, timeZone);
    const outDay = dayKey(s.checkOutAt, timeZone);
    if (inDay >= today && inDay <= last) placed.push({ date: inDay, at: s.checkInAt, item: { kind: "arrival", time: hhmm(s.checkInAt, timeZone), title: `${s.guest} arrives`, line: guests, phase: null, ticketKey: null, caseId: null } });
    if (outDay >= today && outDay <= last) placed.push({ date: outDay, at: s.checkOutAt, item: { kind: "departure", time: hhmm(s.checkOutAt, timeZone), title: `${s.guest} leaves`, line: guests, phase: null, ticketKey: null, caseId: null } });
  }
  for (const j of input.jobs) if (OPEN_TICKET_STATUSES.includes(j.status)) placed.push(...jobItems(j, now, timeZone, today, last));

  const days = new Map<string, Map<string, C.ScheduleItem & { at: number }>>();
  for (const p of placed) {
    if (p.date !== "overdue" && p.date !== "undated" && p.date > last) continue;
    const day = days.get(p.date) ?? new Map();
    const key = [p.item.kind, p.item.title, p.item.time, p.item.line].join("|");
    const seen = day.get(key);
    if (seen) seen.count += 1;
    else day.set(key, { ...p.item, count: 1, at: p.at?.getTime() ?? Number.MAX_SAFE_INTEGER });
    days.set(p.date, day);
  }
  const order = (d: string) => (d === "overdue" ? "0" : d === "undated" ? "9" : `1${d}`);
  return [...days.entries()]
    .sort(([a], [b]) => order(a).localeCompare(order(b)))
    .map(([date, items]) => ({
      date,
      label: dayLabel(date, today),
      items: [...items.values()].sort((a, b) => a.at - b.at || a.title.localeCompare(b.title)).map(({ at: _at, ...i }) => i),
    }));
}
