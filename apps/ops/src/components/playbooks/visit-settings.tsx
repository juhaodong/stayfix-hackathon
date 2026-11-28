import { INTERNAL_WORDING, TEAM_LABEL, type TicketTemplate, type VisitSettings } from "@stayfix/playbook";
import { cn } from "@stayfix/ui/lib/utils";
import { useId, type ReactNode } from "react";

import { FOCUS_RING } from "@/components/shell/buttons";

/**
 * How Fixie finds a time with the guest: the settings of a job's
 * "Book a visit" step, each a question with its answer beside it, and the guest's two lines under
 * them, checked as they are typed (a team's name is underlined and said why). Measurements are the
 * design's.
 */
const FIELD = "flex flex-col gap-[6px]";
const LABEL = "text-sm text-muted-foreground";
const BOX = cn("flex h-10 w-full items-center justify-between rounded-xl border border-border bg-background px-[14px] text-sm", FOCUS_RING);

const hm = (m: number) => (m % 60 === 0 ? `${m / 60} h` : m > 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const daysWord = (d: number[]) => (d.length > 1 && d.every((x, i) => i === 0 || x === d[i - 1]! + 1) ? `${DAYS[d[0]! - 1]}–${DAYS[d[d.length - 1]! - 1]}` : d.map((x) => DAYS[x - 1]).join(", "));
const hoursWord = (v: VisitSettings) => `${daysWord(v.hours.days)}, ${v.hours.from}–${v.hours.to}, ${hm(v.windowMinutes)} windows`;

/** A choice from a short list, drawn as the design's box with its ▾. */
function Pick<T extends string | number>({ label, value, options, word, onChange, slim }: { label: string; value: T; options: T[]; word: (v: T) => string; onChange: (v: T) => void; slim?: boolean }) {
  const id = useId();
  return (
    <div className={cn(FIELD, "min-w-0 flex-1")}>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <span className="relative">
        <select
          id={id}
          value={String(value)}
          onChange={(e) => onChange(options.find((o) => String(o) === e.target.value) ?? value)}
          className={cn(BOX, "cursor-pointer appearance-none pr-8", slim && "h-[22px] rounded-full")}
        >
          {options.map((o) => (
            <option key={String(o)} value={String(o)}>
              {word(o)}
            </option>
          ))}
        </select>
        <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-[14px] -translate-y-1/2 text-[12px]">
          ▾
        </span>
      </span>
    </div>
  );
}

function Radios<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const name = useId();
  return (
    <fieldset className={cn(FIELD, "m-0 min-w-0 flex-1 border-0 p-0")}>
      <legend className={cn(LABEL, "mb-[6px] p-0")}>{label}</legend>
      <span className="flex flex-col gap-[6px] text-sm">
        {options.map((o) => (
          <label key={o.value} className="flex cursor-pointer items-center gap-2">
            <input type="radio" name={name} checked={value === o.value} onChange={() => onChange(o.value)} className="peer sr-only" />
            {/* The design's mark: a 14px ring, its border outside it (17px; 23px when chosen). */}
            <span aria-hidden="true" className={cn("size-[17px] shrink-0 rounded-full border-[1.5px] border-muted-foreground peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50", value === o.value && "size-[23px] border-[4.5px] border-foreground")} />
            {o.label}
          </label>
        ))}
      </span>
    </fieldset>
  );
}

/** A guest line, typed: a team's name in it is underlined and the line says why. */
function GuestLine({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  const bad = INTERNAL_WORDING.test(value);
  const marked: ReactNode[] = [];
  if (bad) {
    const re = new RegExp(INTERNAL_WORDING.source, "gi");
    let at = 0;
    for (const m of value.matchAll(re)) {
      marked.push(value.slice(at, m.index), <u key={m.index} className="decoration-destructive">{m[0]}</u>);
      at = m.index! + m[0].length;
    }
    marked.push(value.slice(at));
  }
  const area = "block w-full rounded-xl border px-[14px] py-[10px] text-sm leading-[1.45] whitespace-pre-wrap";
  return (
    <div className={FIELD}>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <span className="relative block">
        {/* The words under the text field: the same text, its team names underlined (the field's own text stands over it). */}
        <span aria-hidden="true" className={cn(area, "pointer-events-none absolute inset-0 border-transparent text-transparent")}>
          {bad ? marked : value}
        </span>
        <textarea
          id={id}
          value={value}
          rows={1}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={bad || undefined}
          // As tall as its text, as the design draws the guest's lines.
          className={cn(area, "relative field-sizing-content resize-none bg-transparent", bad ? "border-destructive" : "border-border", FOCUS_RING)}
        />
      </span>
      {bad && <span className="text-sm text-destructive">Guests hear roles, not teams: write "a technician".</span>}
    </div>
  );
}

export function VisitSettingsForm({ job, onChange }: { job: TicketTemplate & { visit: VisitSettings }; onChange: (v: VisitSettings) => void }) {
  const v = job.visit;
  const set = (patch: Partial<VisitSettings>) => onChange({ ...v, ...patch });
  return (
    <form className="flex flex-col gap-[14px]" onSubmit={(e) => e.preventDefault()}>
      <Pick label="Who comes" value={v.who} options={["assignee_else_team"] as const as VisitSettings["who"][]} word={() => `The person who takes the job · else anyone in ${TEAM_LABEL[job.team]}`} onChange={(who) => set({ who })} />
      <div className="flex gap-2">
        <Pick slim label="How long" value={v.minutes} options={[15, 30, 45, 60, 90, 120]} word={hm} onChange={(minutes) => set({ minutes, windowMinutes: Math.max(minutes, v.windowMinutes) })} />
        <Pick slim label="Earliest, from now" value={v.leadMinutes} options={[60, 120, 240, 1440]} word={hm} onChange={(leadMinutes) => set({ leadMinutes })} />
        <Pick slim label="Times to offer" value={v.offer} options={[2, 3]} word={String} onChange={(offer) => set({ offer })} />
      </div>
      <Pick
        label="Visit hours"
        value={hoursWord(v)}
        options={[hoursWord(v), hoursWord({ ...v, hours: { days: [1, 2, 3, 4, 5], from: "08:00", to: "18:00" } }), hoursWord({ ...v, hours: { days: [1, 2, 3, 4, 5, 6, 7], from: "08:00", to: "20:00" } })]}
        word={(w) => w}
        onChange={(w) => set({ hours: w.startsWith("Mon–Fri") ? { days: [1, 2, 3, 4, 5], from: "08:00", to: "18:00" } : w.startsWith("Mon–Sun") ? { days: [1, 2, 3, 4, 5, 6, 7], from: "08:00", to: "20:00" } : v.hours })}
      />
      <div className="flex items-start gap-2">
        <Radios
          label="Must happen"
          value={v.within}
          options={[
            { value: "stay", label: "During the guest's stay" },
            { value: "before_next_arrival", label: "Before the next arrival" },
          ]}
          onChange={(within) => set({ within })}
        />
        <Radios
          label="If the guest is out"
          value={v.entry}
          options={[
            { value: "never", label: "Never enter" },
            { value: "ask", label: "Ask the guest first" },
            { value: "key", label: "Enter with the key" },
          ]}
          onChange={(entry) => set({ entry })}
        />
      </div>
      <Pick label="Reminder" value={v.remindMinutesBefore} options={[30, 60, 120]} word={(m) => `${hm(m)} before, to the guest and the ${job.team === "cleaning" ? "cleaner" : "technician"}`} onChange={(remindMinutesBefore) => set({ remindMinutesBefore })} />
      <GuestLine label="The guest reads · offer" value={v.guestLines.offer} onChange={(offer) => set({ guestLines: { ...v.guestLines, offer } })} />
      <GuestLine label="The guest reads · booked" value={v.guestLines.booked} onChange={(booked) => set({ guestLines: { ...v.guestLines, booked } })} />
    </form>
  );
}
