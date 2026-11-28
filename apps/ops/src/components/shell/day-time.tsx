import { cn } from "@stayfix/ui/lib/utils";

/**
 * Picking a day and a time without typing: a select of the next days ("Today", "Tomorrow",
 * "Mon 30 Nov") and one of times in half-hour steps. Values are local to this browser, as the
 * inputs they replace: "YYYY-MM-DDTHH:mm" for a day and time, "YYYY-MM-DD" for a day.
 */
const FIELD = "h-11 min-w-0 rounded-xl border border-input bg-background px-3 text-base";
const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function days(count: number, from = new Date()): { value: string; label: string }[] {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
    const label = i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
    return { value: dayOf(d), label };
  });
}

const TIMES = Array.from({ length: (21 - 7) * 2 + 1 }, (_, i) => `${pad(7 + Math.floor(i / 2))}:${i % 2 ? "30" : "00"}`);

/** The next half hour from now, as a local "YYYY-MM-DDTHH:mm" (tomorrow 09:00 after the last slot). */
export function nextSlot(now = new Date()): string {
  const d = new Date(now);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  const minutes = d.getHours() * 60 + d.getMinutes();
  if (minutes < 7 * 60) d.setHours(9, 0, 0, 0);
  else if (minutes > 21 * 60) {
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
  }
  return `${dayOf(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** An ISO instant as the picker's local "YYYY-MM-DDTHH:mm". */
export const localOf = (iso: string) => {
  const d = new Date(iso);
  return `${dayOf(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function DayTimePicker({ value, onChange, label, optional = false, className }: { value: string; onChange: (v: string) => void; label: string; optional?: boolean; className?: string }) {
  const [day = "", time = ""] = value ? value.split("T") : [];
  const dayList = days(8);
  if (day && !dayList.some((d) => d.value === day)) dayList.push({ value: day, label: new Date(`${day}T12:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) });
  const times = time && !TIMES.includes(time) ? [...TIMES, time].sort() : TIMES;
  return (
    <div role="group" aria-label={label} className={cn("flex gap-2", className)}>
      <select aria-label={`${label}: day`} value={day} onChange={(e) => onChange(e.target.value ? `${e.target.value}T${time || "09:00"}` : "")} className={cn(FIELD, "flex-1")}>
        {optional && <option value="">No time</option>}
        {dayList.map((d) => (
          <option key={d.value} value={d.value}>
            {d.label}
          </option>
        ))}
      </select>
      <select aria-label={`${label}: time`} value={time} disabled={!day} onChange={(e) => onChange(`${day}T${e.target.value}`)} className={cn(FIELD, "w-28")}>
        {times.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
    </div>
  );
}

/** A day only (a part arrives): the next two weeks, or none. */
export function DayPicker({ value, onChange, label, className }: { value: string; onChange: (v: string) => void; label: string; className?: string }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={cn(FIELD, className)}>
      <option value="">Not known yet</option>
      {days(14).map((d) => (
        <option key={d.value} value={d.value}>
          {d.label}
        </option>
      ))}
    </select>
  );
}
