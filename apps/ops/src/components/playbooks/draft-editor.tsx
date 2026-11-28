import type { Priority } from "@stayfix/contracts";
import { INTERNAL_WORDING, TEAM_LABEL, type Condition, type Playbook, type TicketTemplate } from "@stayfix/playbook";
import { cn } from "@stayfix/ui/lib/utils";
import { useId } from "react";

import { FOCUS_RING, QuietButton } from "@/components/shell/buttons";

/**
 * Editing a step of a person's draft: the step's own fields beside the flow, in the node
 * detail. Each change is a JSON merge patch on the playbook (RFC 7396: an array is sent whole) that the
 * page PATCHes; the api checks it as published playbooks are checked and answers with the problems,
 * which stand under the fields. What a step does not own (a condition other than "the guest says",
 * the engine's shape) is read, not edited: the design draws editing as the step's words and settings.
 */

/** A merge patch on the playbook, and what it changes in one line for the draft's history ("why"). */
export type DraftPatch = { patch: Record<string, unknown>; why: string };

const FIELD = "flex flex-col gap-[6px]";
const LABEL = "text-sm text-muted-foreground";
const BOX = cn("w-full rounded-xl border border-border bg-background px-[14px] py-2 text-sm leading-[1.45]", FOCUS_RING);
const TEAMS = Object.keys(TEAM_LABEL) as TicketTemplate["team"][];
const PRIORITIES: Priority[] = ["p1", "p2", "p3", "p4"];
const PRIORITY_WORD: Record<Priority, string> = { p1: "Urgent", p2: "High", p3: "Normal", p4: "Low" };
const SLAS = [30, 60, 120, 240, 480, 1440, 2880];
const slaWord = (m: number) => (m < 60 ? `${m} min` : m < 1440 ? `${m / 60} h` : `${m / 1440} ${m === 1440 ? "day" : "days"}`);

/** Which guest line a step shows: the one its editor offers. */
const GUEST_LINE: Record<string, keyof Playbook["guestComms"]> = { start: "acknowledge", self_serve: "selfServeIntro" };

/** The fields of one step of the draft; `onChange` gets the merge patch of what changed. */
export function DraftEditor({ playbook, nodeKey, kind, onChange, problems }: { playbook: Playbook; nodeKey: string; kind: string; onChange: (p: DraftPatch) => void; problems: string[] }) {
  const fields = fieldsFor(playbook, nodeKey, kind, onChange);
  return (
    <section aria-label="Edit this step" className="flex flex-col gap-[14px] border-t border-border pt-4">
      <span className="text-base font-semibold">Edit this step</span>
      {fields ?? <p className="m-0 text-sm text-muted-foreground">This step follows from the others: change them, or ask Fixie.</p>}
      {problems.length > 0 && (
        <ul role="alert" className="m-0 flex list-none flex-col gap-1 p-0 text-sm text-destructive">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

function fieldsFor(p: Playbook, key: string, kind: string, onChange: (x: DraftPatch) => void) {
  if (key === "start")
    return (
      <>
        <Words label="Fixie hears (one per line)" value={p.signals} onChange={(signals) => onChange({ patch: { signals }, why: "Changed what Fixie hears" })} />
        <GuestLine label="The guest reads first" value={p.guestComms.acknowledge} onChange={(acknowledge) => onChange({ patch: { guestComms: { acknowledge } }, why: "Changed what the guest reads first" })} />
        <Words label="Staff tips (Team only, one per line)" value={p.staffTips} onChange={(staffTips) => onChange({ patch: { staffTips }, why: "Changed the staff tips" })} />
      </>
    );
  if (key === "intake")
    return (
      <List
        label="Fixie asks"
        item="Question"
        items={p.intake}
        text={(q) => q.question}
        add="Add a question"
        make={(question, i) => ({ ...(p.intake[i] ?? { key: `q${Date.now().toString(36)}`, required: false }), question, short: undefined })}
        onChange={(intake) => onChange({ patch: { intake: intake.map(clean) }, why: "Changed what Fixie asks" })}
      />
    );
  if (key === "self_serve" && p.selfServe) {
    const s = p.selfServe;
    return (
      <>
        <List label="The guest tries" item="Step" items={s.fallbackSteps} text={(x) => x} add="Add a step" make={(x) => x} onChange={(fallbackSteps) => onChange({ patch: { selfServe: { fallbackSteps } }, why: "Changed the guest's steps" })} />
        <Text label="The steps in one line" value={s.summary ?? ""} onChange={(summary) => onChange({ patch: { selfServe: { summary: summary || null } }, why: "Changed the steps' line" })} />
        <Pick label="Hand over after" value={s.maxRounds} options={[1, 2, 3]} word={(n) => (n === 1 ? "1 round" : `${n} rounds`)} onChange={(maxRounds) => onChange({ patch: { selfServe: { maxRounds } }, why: "Changed when the steps hand over" })} />
        <GuestLine label="The guest reads before the steps" value={p.guestComms.selfServeIntro ?? ""} onChange={(selfServeIntro) => onChange({ patch: { guestComms: { selfServeIntro } }, why: "Changed what the guest reads before the steps" })} />
      </>
    );
  }
  if (kind === "rule") {
    const rules = p.escalateWhen.flatMap((c, at) => (c.kind === "guest_says" ? [{ c, at }] : []));
    const i = key === "rules" ? 0 : Number(key.split(":")[1]);
    const r = rules[i];
    if (!r) return null;
    const set = (next: Partial<Extract<Condition, { kind: "guest_says" }>>, why: string) =>
      onChange({ patch: { escalateWhen: p.escalateWhen.map((c, at) => (at === r.at ? { ...r.c, ...next } : c)) }, why });
    return (
      <>
        <Words label="When the guest says (one per line)" value={r.c.anyOf} onChange={(anyOf) => set({ anyOf }, "Changed what a rule listens for")} />
        <Text label="The rule in one line (Team only)" value={r.c.line ?? ""} onChange={(line) => set({ line: line || undefined }, "Changed a rule's line")} />
        <Check label="Skip the guest's steps" checked={!!r.c.skipsSelfHelp} onChange={(skipsSelfHelp) => set({ skipsSelfHelp: skipsSelfHelp || undefined }, skipsSelfHelp ? "A rule skips the steps" : "A rule no longer skips the steps")} />
        <QuietButton size="sm" className="self-start" onClick={() => onChange({ patch: { escalateWhen: p.escalateWhen.filter((_, at) => at !== r.at) }, why: "Removed a rule" })}>
          Remove this rule
        </QuietButton>
      </>
    );
  }
  if (kind === "ticket" || kind === "follow_up") {
    const t = p.tickets.find((x) => x.id === key);
    if (!t) return null;
    const set = (next: Partial<TicketTemplate>, why: string) => onChange({ patch: { tickets: p.tickets.map((x) => (x.id === t.id ? { ...x, ...next } : x)) }, why });
    return (
      <>
        <Text label="The job in a few words" value={t.name ?? ""} onChange={(name) => set({ name: name || undefined }, "Renamed a job")} />
        <Text label="Its title on the Board" value={t.title} onChange={(title) => set({ title }, "Changed a job's title")} />
        <div className="flex gap-2">
          <Pick label="Team" value={t.team} options={TEAMS} word={(x) => TEAM_LABEL[x]} onChange={(team) => set({ team }, "Moved a job to another team")} />
          <Pick label="Priority" value={t.priority} options={PRIORITIES} word={(x) => PRIORITY_WORD[x]} onChange={(priority) => set({ priority }, "Changed a job's priority")} />
          <Pick label="Due within" value={t.slaMinutes} options={SLAS.includes(t.slaMinutes) ? SLAS : [...SLAS, t.slaMinutes].sort((a, b) => a - b)} word={slaWord} onChange={(slaMinutes) => set({ slaMinutes }, "Changed when a job is due")} />
        </div>
        {kind === "ticket" && <Check label="The guest waits for this job" checked={!!t.guestFacing} onChange={(guestFacing) => set({ guestFacing }, guestFacing ? "The guest waits for a job" : "The guest no longer waits for a job")} />}
        {t.guestFacing && <GuestLine label="The guest reads when it opens" value={p.guestComms.escalated} onChange={(escalated) => onChange({ patch: { guestComms: { escalated } }, why: "Changed what the guest reads when the job opens" })} />}
        {p.tickets.length > 1 && (
          <QuietButton size="sm" className="self-start" onClick={() => onChange({ patch: { tickets: p.tickets.filter((x) => x.id !== t.id) }, why: "Removed a job" })}>
            Remove this job
          </QuietButton>
        )}
      </>
    );
  }
  const line = GUEST_LINE[key];
  return line ? <GuestLine label="The guest reads" value={String(p.guestComms[line] ?? "")} onChange={(v) => onChange({ patch: { guestComms: { [line]: v } }, why: "Changed what the guest reads" })} /> : null;
}

/** "Add a rule" and "Add a job" on the draft bar: a new step with the playbook's defaults, then chosen. */
export function addRule(p: Playbook): DraftPatch & { key: string } {
  const n = p.escalateWhen.filter((c) => c.kind === "guest_says").length;
  return { key: n === 0 ? "rules" : `rules:${n}`, patch: { escalateWhen: [...p.escalateWhen, { kind: "guest_says", anyOf: ["new words"], line: "A new rule" }] }, why: "Added a rule" };
}
export function addJob(p: Playbook): DraftPatch & { key: string } {
  const like = p.tickets.find((t) => !t.when) ?? p.tickets[0];
  const id = `job_${Date.now().toString(36)}`;
  const job: TicketTemplate = { id, team: like?.team ?? "property_management", title: "A new job", description: "What the team does.", priority: "p3", slaMinutes: 240, scope: like?.scope ?? "reservation" };
  return { key: id, patch: { tickets: [...p.tickets, job] }, why: "Added a job" };
}

/** Drops the flow's short words of a question when its words change (they would say the old question). */
const clean = <T extends object>(x: T): T => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined)) as T;

function Text({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className={FIELD}>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <textarea id={id} rows={1} value={value} onChange={(e) => onChange(e.target.value)} className={cn(BOX, "field-sizing-content resize-none")} />
    </div>
  );
}

/** Words one per line (what Fixie hears, a rule's words, tips): blank lines are dropped. */
function Words({ label, value, onChange }: { label: string; value: string[]; onChange: (v: string[]) => void }) {
  const id = useId();
  return (
    <div className={FIELD}>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <textarea
        id={id}
        rows={Math.max(2, value.length)}
        defaultValue={value.join("\n")}
        onChange={(e) => onChange(e.target.value.split("\n").map((s) => s.trim()).filter(Boolean))}
        className={cn(BOX, "field-sizing-content resize-none")}
      />
    </div>
  );
}

/** What the guest reads, checked as it is typed: a team's name is not for guests (the api says so too). */
function GuestLine({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  const bad = INTERNAL_WORDING.test(value);
  return (
    <div className={FIELD}>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <textarea id={id} rows={1} value={value} aria-invalid={bad || undefined} onChange={(e) => onChange(e.target.value)} className={cn(BOX, "field-sizing-content resize-none", bad && "border-destructive")} />
      {bad && <span className="text-sm text-destructive">Guests hear roles, not teams: write "a technician".</span>}
    </div>
  );
}

/** An ordered list of lines (questions, steps), each its own field, with Add and Remove. */
function List<T>({ label, item, items, text, add, make, onChange }: { label: string; item: string; items: T[]; text: (x: T) => string; add: string; make: (text: string, i: number) => T; onChange: (next: T[]) => void }) {
  const id = useId();
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
      <legend className={cn(LABEL, "mb-[6px] p-0")}>{label}</legend>
      {items.map((x, i) => (
        <span key={i} className="flex items-start gap-2">
          <label htmlFor={`${id}-${i}`} className="sr-only">
            {`${item} ${i + 1}`}
          </label>
          <textarea id={`${id}-${i}`} rows={1} value={text(x)} onChange={(e) => onChange(items.map((y, j) => (j === i ? make(e.target.value, i) : y)))} className={cn(BOX, "field-sizing-content resize-none")} />
          <QuietButton size="sm" aria-label={`Remove ${item.toLowerCase()} ${i + 1}`} onClick={() => onChange(items.filter((_, j) => j !== i))}>
            Remove
          </QuietButton>
        </span>
      ))}
      <QuietButton size="sm" className="self-start" onClick={() => onChange([...items, make("", items.length)])}>
        {add}
      </QuietButton>
    </fieldset>
  );
}

function Pick<T extends string | number>({ label, value, options, word, onChange }: { label: string; value: T; options: readonly T[]; word: (v: T) => string; onChange: (v: T) => void }) {
  const id = useId();
  return (
    <div className={cn(FIELD, "min-w-0 flex-1")}>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <span className="relative">
        <select id={id} value={String(value)} onChange={(e) => onChange(options.find((o) => String(o) === e.target.value) ?? value)} className={cn(BOX, "h-10 cursor-pointer appearance-none pr-8")}>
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

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className={cn("size-4 cursor-pointer accent-foreground", FOCUS_RING)} />
      {label}
    </label>
  );
}
