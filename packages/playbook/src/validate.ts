import { ApplianceKind, DoorKind, Priority, Severity, StayTimeChange, TeamKind } from "@stayfix/contracts";
import { z } from "zod";
import { DANGER_LANGS, END_KINDS, PLAYBOOK_GROUPS, PLAYBOOK_PAPERS, STAY_FACTS, type EndKind, type Playbook } from "./types.js";

/**
 * The rules every playbook keeps, as one function: the package tests check the playbooks in code
 * with it, and the api runs it before anything is stored or published. Strict: unknown keys are
 * refused and every text and number has a limit, and what gets stored is the parsed value, never
 * the raw input.
 */

const text = (max: number) => z.string().trim().min(1).max(max);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "times are HH:MM");
const snake = (max: number, what: string) => z.string().max(max).regex(/^[a-z][a-z0-9_]*$/, `${what} are snake_case`);

/** The "a person was asked for" ticket of every case (case-workflow.service HANDOVER_STEP). */
export const RESERVED_STEP_IDS = ["guest_asked_for_person"] as const;

const Condition = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("on_report") }),
  z.strictObject({ kind: z.literal("always") }),
  z.strictObject({ kind: z.literal("self_serve_failed") }),
  z.strictObject({ kind: z.literal("guest_requests_human") }),
  z.strictObject({ kind: z.literal("night"), fromHour: z.number().int().min(0).max(23), toHour: z.number().int().min(0).max(23) }),
  z.strictObject({ kind: z.literal("next_checkin_within"), hours: z.number().positive().max(24 * 30) }),
  z.strictObject({ kind: z.literal("guest_says"), anyOf: z.array(text(60)).min(1).max(20), line: text(200).optional(), skipsSelfHelp: z.boolean().optional() }),
  z.strictObject({ kind: z.literal("severity_at_least"), level: Severity }),
  z.strictObject({ kind: z.literal("repeat_issue"), withinDays: z.number().int().positive().max(365) }),
  z.strictObject({ kind: z.literal("door_lock"), is: z.array(DoorKind).min(1).max(3) }),
]);

const TicketTemplate = z.strictObject({
  id: snake(64, "ticket template ids").refine((id) => !(RESERVED_STEP_IDS as readonly string[]).includes(id), "this ticket template id is reserved"),
  name: text(60).optional(),
  team: TeamKind,
  // Placeholders are filled in at escalation (a unit code, a summary): leave room under the column's 255.
  title: text(160),
  description: text(1000),
  priority: Priority,
  slaMinutes: z.number().int().positive().max(30 * 24 * 60),
  dueBeforeNextArrivalMinutes: z.number().int().nonnegative().max(7 * 24 * 60).optional(),
  scope: z.enum(["reservation", "unit", "building"]),
  when: Condition.optional(),
  guestFacing: z.boolean().optional(),
  widenBeforeArrival: z.boolean().optional(),
  /** The documents work adds this to `TicketTemplate`: a template that warrants a notice to the insurer. */
  insuranceNotice: z.strictObject({ title: text(160), why: text(500) }).optional(),
  visit: z
    .strictObject({
      who: z.literal("assignee_else_team"),
      minutes: z.number().int().positive().max(8 * 60),
      windowMinutes: z.number().int().positive().max(8 * 60),
      leadMinutes: z.number().int().nonnegative().max(7 * 24 * 60),
      hours: z.strictObject({ days: z.array(z.number().int().min(1).max(7)).min(1).max(7), from: z.string().regex(/^\d{2}:\d{2}$/), to: z.string().regex(/^\d{2}:\d{2}$/) }),
      within: z.enum(["stay", "before_next_arrival"]),
      offer: z.number().int().min(2).max(3),
      entry: z.enum(["never", "ask", "key"]),
      remindMinutesBefore: z.number().int().nonnegative().max(24 * 60),
      guestLines: z.strictObject({ offer: text(300), booked: text(300), reminder: text(300).optional() }),
    })
    .refine((v) => v.minutes <= v.windowMinutes, { message: "a visit takes no longer than the window the guest is offered", path: ["minutes"] })
    .optional(),
});

/** An emergency number: digits (and spaces). */
const PHONE = z.string().regex(/^[0-9 +]{2,15}$/, "an emergency number is digits");

const GuestCommsShape = z.strictObject({
  acknowledge: text(300),
  selfServeIntro: text(300).optional(),
  escalated: text(300),
  ticketAcknowledged: text(300),
  etaSet: text(300),
  etaMissed: text(300).optional(),
  inProgress: text(300).optional(),
  resolvedCheck: text(300),
  confirmYes: text(40).optional(),
  confirmNo: text(40).optional(),
});

/** One language's danger texts: hand-written, posted as written. */
const DangerTexts = z.strictObject({
  first: text(200),
  steps: z.array(text(200)).min(1).max(10),
  call: text(100),
  fireLine: text(100),
  emergencyLine: text(100),
  gasLine: text(100).optional(),
  after: text(200),
  whereUnknown: text(200).optional(),
  next: text(300),
  person: text(200),
  noPerson: text(200),
  unreachable: text(200).optional(),
  intake: z.array(text(300)).max(5),
  repeat: text(200),
  falseAlarm: text(400),
  thanks: text(300),
  comms: GuestCommsShape.extend({ assigned: text(300), onHold: text(300), timeWithdrawn: text(300) }),
});

/** The shape of a `Playbook`, for JSON that comes from the database, a person or a model. */
export const PlaybookShape = z.strictObject({
  id: snake(64, "playbook ids"),
  title: text(80),
  repairedThing: text(40).optional(),
  problemOf: z.enum(["apartment", "stay"]).optional(),
  category: z.enum(["utilities", "access", "cleanliness", "noise", "amenities", "safety", "checkin", "billing"]),
  signals: z.array(text(60)).max(60),
  defaultSeverity: Severity,
  intake: z.array(z.strictObject({ key: snake(64, "intake keys"), question: text(300), required: z.boolean(), short: text(60).optional() })).max(10),
  selfServe: z
    .strictObject({ appliance: ApplianceKind.optional(), fallbackSteps: z.array(text(300)).min(1).max(10), maxRounds: z.number().int().positive().max(5), summary: text(120).optional(), door: z.array(DoorKind).min(1).max(3).optional() })
    .optional(),
  escalateWhen: z.array(Condition).min(1).max(12),
  tickets: z.array(TicketTemplate).max(10),
  guestComms: GuestCommsShape,
  staffTips: z.array(text(300)).max(10),
  raiseAtNight: z.boolean().optional(),
  escalatesWith: z.array(z.string()).max(4).optional(),
  danger: z
    .strictObject({
      emergency: z
        .record(z.string().regex(/^[A-Z]{2}$/, "countries are ISO codes (DE, AT)"), z.strictObject({ fire: PHONE, gas: PHONE.optional() }))
        .refine((m) => Object.keys(m).length > 0, "at least one country"),
      rule: z.enum(["gas", "water"]),
      callPerson: text(200),
      appliance: ApplianceKind.optional(),
      // Every language the texts are written in, each with every text (an unknown one is refused).
      texts: z.strictObject(Object.fromEntries(DANGER_LANGS.map((l) => [l, DangerTexts])) as Record<(typeof DANGER_LANGS)[number], typeof DangerTexts>),
      buildingNotice: z.strictObject({ title: text(80), lines: z.array(text(300)).min(1).max(5) }).optional(),
    })
    .optional(),
  // The workflow: display and validation only.
  saying: text(80).optional(),
  about: text(300).optional(),
  labels: z.record(z.string().regex(/^[a-z_.:0-9]+$/), z.string().trim().max(300)).optional(),
  group: z.enum(PLAYBOOK_GROUPS).optional(),
  start: z.strictObject({ event: z.literal("checked_out") }).optional(),
  answers: z.array(z.enum(STAY_FACTS)).max(STAY_FACTS.length).optional(),
  decision: z
    .strictObject({
      by: z.enum(["on_duty", "lead"]),
      limitEur: z.number().int().positive().max(10_000).optional(),
      aboveTo: z.literal("lead").optional(),
      dueMinutes: z.number().int().positive().max(7 * 24 * 60),
      guestLines: z.strictObject({ waiting: text(300), yes: text(300), no: text(300) }),
    })
    .optional(),
  papers: z.array(z.enum(PLAYBOOK_PAPERS)).max(6).optional(),
  stayChange: z.enum(["move", "dates", "extend"]).optional(),
  answerOnly: z.strictObject({ how: text(600), fault: text(300) }).optional(),
  settle: z
    .strictObject({
      changes: z.array(StayTimeChange).min(1).max(3),
      toPerson: z.array(z.strictObject({ kind: z.enum(["money", "needs_answer"]), when: text(200) })).max(4),
      guestLines: z.strictObject({
        confirmed: text(300),
        notPossible: text(300),
        confirm: text(300).optional(),
        offerLuggage: text(300).optional(),
        leaving: z.strictObject({ smart_lock: text(300), key_box: text(300), physical_key: text(300) }).optional(),
        reasons: z.strictObject({ next_guest: text(200).optional(), cleaning: text(200).optional(), house_rules: text(200).optional(), plan: text(200).optional(), pests: text(200).optional() }).optional(),
      }),
      plan: z
        .strictObject({
          latestCheckOut: hhmm,
          earliestCheckIn: hhmm,
          cleaningMinutes: z.number().int().min(30).max(8 * 60),
          minGainMinutes: z.number().int().min(0).max(6 * 60),
        })
        .optional(),
    })
    .optional(),
  goesTo: z.array(z.strictObject({ when: Condition, playbookId: snake(64, "playbook ids"), why: text(120), title: text(60).optional() })).max(4).optional(),
  ends: z.array(z.enum(END_KINDS)).min(1).max(8).optional(),
  endsAt: z.array(z.strictObject({ kind: z.enum(END_KINDS), from: z.string().regex(/^[a-z_:0-9]+$/).max(64), label: text(80).optional() })).max(10).optional(),
  extraSteps: z
    .array(z.strictObject({ after: z.string().max(64), key: snake(64, "step keys"), kind: z.enum(["rule", "decision", "paper"]), label: text(80), title: text(120), lines: z.array(text(200)).max(3) }))
    .max(4)
    .optional(),
  catalogueOnly: z.boolean().optional(),
});

/**
 * Words that name an internal team or its kind: guests hear roles ("a technician"), never these
 * ("Property Management Berlin", "the maintenance team", "Guest Experience", "CleanCrew"). A team's own
 * name counts too (the overlay's and the pack's: "Sauber & Co Wien"). "Our team" / "the team" as a
 * general word is fine.
 */
export const INTERNAL_WORDING =
  /\b(maintenance|local[_ ]ops|property[_ ]management|guest[_ ]comm(s|unication)?|guest[_ ]experience|central[_ ]ops|finops|building services|cleancrew|sauber & co)\b|\b(cleaning|local|ops|building|service|services) team\b|\bcleaning (berlin|vienna|wien|munich|münchen)\b/i;

/** Facts the dispatcher can't re-check later: never a ticket template's `when`. */
const ESCALATION_ONLY = new Set(["self_serve_failed", "guest_requests_human"]);

export interface ValidateOptions {
  /**
   * The versions this one replaces (the one in code, the one in force). Every ticket template id
   * of theirs must still be there: tickets store it as `playbookStep` under a unique index, and
   * reopening and widening on old cases look it up.
   */
  base?: readonly (Playbook | undefined)[];
}

const where = (path: PropertyKey[]) => (path.length ? path.map(String).join(".") : "playbook");

export type ParsedPlaybook = { ok: true; playbook: Playbook; problems: [] } | { ok: false; playbook: null; problems: string[] };

/** Parse and check a playbook. On success `playbook` is the parsed value: store that one. */
/**
 * The variables a guest line may hold: a time (masked as a number when translated), who comes
 * by role (words, translated with the line), the apartment and its appliance (masked as values). Never a
 * guest's name, a booking code or a case's own summary: a guest line is cached for every guest.
 */
export const GUEST_LINE_VARIABLES = new Set(["eta", "role", "theRole", "aRole", "unit.code", "unit.name", "appliance.model"]);

/** The `guestComms` lines that go through the translator's `fixed()`: status lines, updates, the confirm question and its answers. */
export const FIXED_GUEST_COMMS = new Set(["escalated", "ticketAcknowledged", "etaSet", "etaMissed", "inProgress", "resolvedCheck", "confirmYes", "confirmNo"]);

/**
 * A guest line is a fixed sentence, translated once and kept for every guest: it may name only
 * what is the same for everyone or masked when it is translated, never a person. Only the lines that go
 * through the translator's `fixed()` are checked (`FIXED_GUEST_COMMS`: not `acknowledge` /
 * `selfServeIntro`, inside Fixie's own replies), and not a playbook with `danger` (its lines are
 * safety instructions "as written", never translated). `{emergency.*}` (the emergency number) is a
 * number: masked, always allowed. Exported for tests.
 */
export function fixedLineProblems(p: Pick<Playbook, "guestComms"> & { danger?: unknown }): string[] {
  if (p.danger) return [];
  const problems: string[] = [];
  for (const [k, line] of Object.entries(p.guestComms)) {
    if (!FIXED_GUEST_COMMS.has(k)) continue;
    for (const m of (line ?? "").matchAll(/\{([\w.]+)\}/g)) {
      const name = m[1]!;
      if (!GUEST_LINE_VARIABLES.has(name) && !name.startsWith("emergency.")) problems.push(`guestComms.${k}: {${name}} cannot be in a guest line (only ${[...GUEST_LINE_VARIABLES].map((v) => `{${v}}`).join(", ")})`);
    }
  }
  return problems;
}

export function parsePlaybook(input: unknown, { base = [] }: ValidateOptions = {}): ParsedPlaybook {
  const parsed = PlaybookShape.safeParse(input);
  if (!parsed.success) return { ok: false, playbook: null, problems: parsed.error.issues.map((i) => `${where(i.path)}: ${i.message}`) };
  const p = parsed.data as Playbook;
  const problems: string[] = [];

  const dupes = (ids: string[]) => [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  for (const id of dupes(p.tickets.map((t) => t.id))) problems.push(`tickets: the id "${id}" is used twice`);
  for (const key of dupes(p.intake.map((q) => q.key))) problems.push(`intake: the key "${key}" is used twice`);

  for (const t of p.tickets) {
    if (t.when && ESCALATION_ONLY.has(t.when.kind)) problems.push(`tickets.${t.id}: "${t.when.kind}" only exists at escalation time, it can't open a ticket later`);
  }
  if (p.tickets.filter((t) => !t.when && t.guestFacing).length > 1) problems.push("tickets: more than one guest-facing ticket opens on escalation");
  // A danger: no repair steps for the guest, escalated at once, its jobs Urgent within half an hour.
  if (p.danger) {
    if (p.selfServe) problems.push("selfServe: a danger has no repair steps for the guest, only what keeps people safe");
    if (!p.escalateWhen.some((c) => c.kind === "always")) problems.push('escalateWhen: a danger escalates at once ("always")');
    for (const t of p.tickets.filter((x) => !x.when)) {
      if (t.priority !== "p1" || t.slaMinutes > 30) problems.push(`tickets.${t.id}: a danger's job is Urgent (p1) within 30 minutes`);
    }
    if (p.defaultSeverity !== "critical") problems.push("defaultSeverity: a danger is critical (the guest app offers Call us)");
    if (!p.tickets.some((t) => !t.when && t.guestFacing && t.priority === "p1")) problems.push("tickets: a danger opens a guest-facing Urgent job at once");
    const keys = (o: object) => Object.keys(o).sort().join(",");
    for (const lang of DANGER_LANGS) {
      const t = p.danger.texts[lang];
      if (!t) continue; // the shape says which language is missing
      if (t.intake.length !== p.intake.length) problems.push(`danger.texts.${lang}.intake: one question for each of the playbook's intake questions`);
      if (t.person.includes("{person}")) problems.push(`danger.texts.${lang}.person: names nobody ({person}): a colleague is named only once they wrote`);
      if (!t.fireLine.includes("{emergency.fire}")) problems.push(`danger.texts.${lang}.fireLine: says the fire brigade's number ({emergency.fire})`);
      if (!t.emergencyLine.includes("{number}")) problems.push(`danger.texts.${lang}.emergencyLine: says the number ({number})`);
      if (t.gasLine && !t.gasLine.includes("{emergency.gas}")) problems.push(`danger.texts.${lang}.gasLine: says the gas emergency number ({emergency.gas})`);
      // Every language has every line the English has: the same optional texts, the same status lines.
      const en = p.danger.texts.en;
      if (!!t.gasLine !== !!en.gasLine || !!t.whereUnknown !== !!en.whereUnknown) problems.push(`danger.texts.${lang}: the same texts as the English (gasLine, whereUnknown)`);
      if (keys(t.comms) !== keys({ ...p.guestComms, assigned: "", onHold: "", timeWithdrawn: "" })) problems.push(`danger.texts.${lang}.comms: one line for each of the playbook's guestComms, and assigned, onHold, timeWithdrawn`);
      // No number written into a sentence: the numbers are data, by country.
      const said = [t.first, ...t.steps, t.call, t.after, t.next, ...t.intake, t.repeat, t.falseAlarm, t.thanks].join(" ");
      if (/\b\d{3}\b/.test(said)) problems.push(`danger.texts.${lang}: an emergency number is written into a sentence; use {emergency.fire} in fireLine`);
    }
    // The English status lines are the playbook's own.
    for (const [k, line] of Object.entries(p.guestComms)) {
      if (p.danger.texts.en && (p.danger.texts.en.comms as unknown as Record<string, string | undefined>)[k] !== line) problems.push(`danger.texts.en.comms.${k}: the same as guestComms.${k}`);
    }
  }

  // Everything the guest hears: the comms lines, and the questions and steps the concierge says.
  const heard: [string, string][] = [
    ...Object.entries(p.guestComms).map(([k, line]): [string, string] => [`guestComms.${k}`, line ?? ""]),
    ...p.intake.map((q): [string, string] => [`intake.${q.key}`, q.question]),
    ...(p.selfServe?.fallbackSteps ?? []).map((s, i): [string, string] => [`selfServe.fallbackSteps.${i}`, s]),
    // A visit's lines are the guest's too.
    ...p.tickets.flatMap((t) => Object.entries(t.visit?.guestLines ?? {}).map(([k, line]): [string, string] => [`tickets.${t.id}.visit.guestLines.${k}`, line ?? ""])),
    ...settleLines(p),
  ];
  for (const [at, line] of heard) {
    if (INTERNAL_WORDING.test(line)) problems.push(`${at}: the guest hears roles, never team names ("${line}")`);
  }
  problems.push(...fixedLineProblems(p));
  problems.push(...workflowProblems(p));

  const kept = new Set(p.tickets.map((t) => t.id));
  for (const b of base) {
    if (!b || b.id !== p.id) continue;
    // A danger stays a danger: its precedence, its call to a person and its Urgent job.
    if (b.danger && !p.danger) problems.push("danger: this playbook is a danger to people; a revision keeps it one");
    for (const t of b.tickets) {
      if (!kept.has(t.id)) problems.push(`tickets: "${t.id}" is gone; old cases have tickets with this step, keep its id`);
    }
  }
  const unique = [...new Set(problems)];
  return unique.length ? { ok: false, playbook: null, problems: unique } : { ok: true, playbook: p, problems: [] };
}

/**
 * Each end a workflow lists can be reached from what it has: a refund needs a paper or work a
 * person can refund for, a hand-over to another playbook needs `goesTo`, and so on.
 */
/**
 * Ends that can be checked exactly against what the playbook has. The other ends
 * (fixed and confirmed, a visit, moved, a refund, answered, an emergency, a person, quiet again) depend on
 * how a case goes, not on the playbook's shape alone, so they are display only and not checked here.
 */
const REACHED_BY: Partial<Record<EndKind, (p: Playbook) => boolean>> = {
  goes_to: (p) => !!p.goesTo?.length,
  paper_sent: (p) => !!p.papers?.length,
  extended: (p) => p.stayChange === "extend" || p.stayChange === "dates",
  ready_next_guest: (p) => p.start?.event === "checked_out" && p.tickets.length > 0,
  checked: (p) => p.tickets.some((t) => !!t.when),
  no_refund: (p) => !!p.decision,
};

/** The workflow's own rules: reachable ends, a decision's guest lines in roles, no hand-over to itself. */
export function workflowProblems(p: Playbook): string[] {
  const problems: string[] = [];
  for (const e of p.ends ?? []) if (REACHED_BY[e] && !REACHED_BY[e](p)) problems.push(`ends: "${e}" cannot be reached from what this playbook has`);
  if (!!p.ends?.includes("goes_to") !== !!p.goesTo?.length) problems.push('ends: "goes_to" and goesTo come together');
  for (const [k, line] of Object.entries(p.decision?.guestLines ?? {})) {
    if (INTERNAL_WORDING.test(line)) problems.push(`decision.guestLines.${k}: the guest hears roles, never team names ("${line}")`);
  }
  if (p.decision?.aboveTo && p.decision.by === "lead") problems.push("decision: a lead decides already; aboveTo is for the colleague on duty");
  for (const g of p.goesTo ?? []) if (g.playbookId === p.id) problems.push(`goesTo: "${p.id}" cannot hand over to itself`);
  if (p.start && p.signals.length) problems.push("start: a workflow started by an event has no guest signals");
  return problems;
}

/** What is wrong with a playbook, as sentences; empty when it can be used. */
export function validatePlaybook(input: unknown, options: ValidateOptions = {}): string[] {
  return parsePlaybook(input, options).problems;
}

/**
 * Hand-overs between playbooks: each goes to a playbook of the set, and none goes round in a
 * circle. A circle is a playbook met again on the current path, so two hand-overs that meet further on
 * (A → B → D and A → C → D) are not one. Checked for the code's set and again when a
 * revision is published (the api, with the set it would join).
 */
export function handoverProblems(list: readonly Pick<Playbook, "id" | "goesTo">[]): string[] {
  const byId = new Map(list.map((p) => [p.id, p]));
  const problems: string[] = [];
  for (const p of list) {
    for (const g of p.goesTo ?? []) if (!byId.has(g.playbookId)) problems.push(`${p.id}: goesTo "${g.playbookId}" is not a playbook`);
    const onPath = new Set<string>();
    const circles = (id: string): boolean => {
      if (onPath.has(id)) return true;
      onPath.add(id);
      const found = (byId.get(id)?.goesTo ?? []).some((g) => circles(g.playbookId));
      onPath.delete(id);
      return found;
    };
    if (circles(p.id)) problems.push(`${p.id}: its hand-overs go round in a circle`);
  }
  return problems;
}

/** The playbooks of one set have different ids, hand over within the set, and each is valid. */
export function validatePlaybookSet(list: readonly Playbook[]): string[] {
  const ids = list.map((p) => p.id);
  const twice = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  const links = handoverProblems(list);
  return [...twice.map((id) => `the playbook id "${id}" is used twice`), ...links, ...list.flatMap((p) => validatePlaybook(p).map((e) => `${p.id}: ${e}`))];
}

/** What the guest reads after Fixie changes, or cannot change, the stay's times. */
function settleLines(p: Playbook): [string, string][] {
  const g = p.settle?.guestLines;
  if (!g) return [];
  const { leaving, reasons, ...lines } = g;
  return [
    ...Object.entries(lines).map(([k, line]): [string, string] => [`settle.guestLines.${k}`, line ?? ""]),
    ...Object.entries(leaving ?? {}).map(([k, line]): [string, string] => [`settle.guestLines.leaving.${k}`, line]),
    ...Object.entries(reasons ?? {}).map(([k, line]): [string, string] => [`settle.guestLines.reasons.${k}`, line ?? ""]),
  ];
}
