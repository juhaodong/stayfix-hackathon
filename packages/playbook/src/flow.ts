import type { Priority } from "@stayfix/contracts";
import { TEAM_LABEL } from "./chapters.js";
import { describe, fill } from "./engine.js";
import type { Condition, EndKind, Playbook, PlaybookGroup, TicketTemplate } from "./types.js";

/**
 * A playbook as a workflow: what the Playbooks page draws. Pure and templated, like every
 * other sentence the console shows about playbooks: the catalogue's shape and the flow's nodes, edges
 * and ends come from the playbook's data, never from a model; where the playbook says it better
 * (`labels`, `endsAt`, `extraSteps`) its own words win. Node keys are the trace's step keys (
 * `PlaybookStage.key`), so a case's step links to its node. In a line, `*word*` is said with weight.
 */

/** The step kinds a flow draws: the workflow's vocabulary plus the start. */
export type FlowKind = "start" | "intake" | "answer" | "rule" | "self_serve" | "decision" | "handover" | "ticket" | "visit" | "paper" | "stay_change" | "follow_up";
export type Lane = "guest" | "fixie" | "team";

export interface FlowOutcome {
  label: string;
  /** "→" goes to an end on the right, "↓" carries on down the flow. */
  arrow: "→" | "↓";
  count: string | null;
}

export interface FlowNode {
  key: string;
  kind: FlowKind;
  lane: Lane;
  /** The small line above the title: "Fixie asks first · 3 questions". */
  label: string;
  title: string;
  /** Lines under the title (who, how soon, what the rule does); `*x*` is weighted. */
  lines: string[];
  /** Where the flow goes from here, with counts from closed cases when known. */
  outcomes: FlowOutcome[];
  /** The detail panel: the step's facts, what the guest reads, the staff tip. */
  detail: {
    /** The small line above the heading (the label without its asides). */
    kicker: string;
    heading: string;
    facts: { label: string; value: string }[];
    /** Column heads when the facts are a table ("From the stay", "Given"). */
    factsHead?: [string, string];
    /** A plain line after the facts ("The apartment's own boiler steps win when it has them."). */
    note?: string | null;
    /** How it went, under the facts ("Worked: 17 of 41 · ends: fixed and confirmed"). */
    outcomes?: { label: string; value: string }[];
    guestReads: string | null;
    guestReadsAfter?: string | null;
    staffTip: string | null;
  };
}

export interface FlowEnd {
  key: string;
  kind: EndKind;
  label: string;
  /** The node it branches from. */
  from: string;
  count: string | null;
}

export interface PlaybookFlow {
  id: string;
  title: string;
  group: PlaybookGroup;
  /** The page's sentence under its title, cases filled in. */
  about: string | null;
  nodes: FlowNode[];
  ends: FlowEnd[];
}

/** Counts from closed cases (`flowStats`): per step that has ways out, and per end ("refund_sent@fix_boiler"). */
export interface FlowStats {
  total: number;
  worked: number;
  stillNotWorking: number;
  askedForPerson: number;
  ends: Record<string, number>;
  /** Per step ("answers", "self_serve"): how many reached it and how they went on. Wins over the totals above. */
  steps?: Record<string, { total: number; worked: number; failed: number; person: number }>;
}

export const GROUP_LABEL: Record<PlaybookGroup, { label: string; hint: string | null }> = {
  repair: { label: "Repair and cleaning", hint: "something in the apartment does not work" },
  access: { label: "Access", hint: "getting in" },
  money: { label: "Money", hint: "refunds and payments" },
  stay: { label: "Stay changes", hint: "dates, apartment, booking" },
  info: { label: "Information and papers", hint: null },
  handover: { label: "Hand-over and complaints", hint: null },
  safety: { label: "Safety", hint: null },
  between_stays: { label: "Between stays", hint: "starts from a check-out, not from a guest" },
};

const PRIORITY: Record<Priority, string> = { p1: "Urgent", p2: "High", p3: "Normal", p4: "Low" };

/** What Fixie answers from, as the detail's table rows say it, and when it may. */
const FACT: Record<string, { row: string; title: string; when: string }> = {
  address: { row: "Address and entrance", title: "address", when: "Any time after booking" },
  entrance: { row: "Entrance", title: "entrance", when: "Any time after booking" },
  keybox: { row: "Key box place", title: "key box", when: "Any time after booking" },
  doorCode: { row: "Door code", title: "door code", when: "From 08:00 on the arrival day, in the chat only" },
  checkInTime: { row: "Check-in time", title: "check-in time", when: "Any time" },
  wifi: { row: "Wi-Fi name and password", title: "Wi-Fi", when: "From the arrival day" },
  payLink: { row: "How to pay", title: "how to pay", when: "Any time after booking" },
};

const PAPER_LABEL: Record<string, string> = {
  compensation: "Refund",
  apartment_change: "New apartment and access",
  stay_confirmation: "Stay confirmation",
  landlord_confirmation: "Proof of stay for the registration office",
};

export const END_LABEL: Record<EndKind, string> = {
  fixed_confirmed: "Fixed and confirmed",
  visit_done: "Visit done",
  moved: "The guest moved",
  refund_sent: "Refund sent",
  no_refund: "No refund, reason told",
  answered: "Answered",
  goes_to: "Goes to another playbook",
  checked: "Checked before arrival",
  emergency: "Emergency line",
  handed_to_person: "A person answers",
  paper_sent: "Paper sent",
  extended: "Extended",
  quiet_again: "Quiet again",
  ready_next_guest: "Ready for the next guest",
};

/** The "Book a visit" step of a job: its own key, after the job's. */
export const visitKey = (ticketId: string) => `${ticketId}:visit`;

/** Sample values for the guest lines the page shows ("We've refunded {amount}…"): a line reads as the guest would read it. */
const EXAMPLE: Record<string, unknown> = { case: "C-142 · No hot water · 14 h without", amount: "€48", reason: "the hot water came back within the hour", eta: "09:40", doorCode: "{doorCode}" };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "2 h", "30 min", "2 days": hours up to two days. */
const duration = (min: number) => (min >= 2 * 1440 && min % 1440 === 0 ? `${min / 1440} days` : min % 60 === 0 ? `${min / 60} h` : `${min} min`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** A template's name for the page: its `name`, else its title without placeholders. */
export const templateTitle = (t: Pick<TicketTemplate, "title" | "name">, vars: Record<string, unknown> = {}) =>
  t.name ?? fill(t.title, vars).replace(/\s*\{[^}]+\}/g, "").replace(/\s+(at|in|for)$/, "").trim();
/** A step in a few words: its first clause ("Find the boiler (usually …)." → "find the boiler"). */
const shortStep = (s: string) => s.split(/[.:(,]/)[0]!.trim().replace(/^./, (c) => c.toLowerCase());
const num = (n: number | undefined) => (n ? String(n) : null);
const of = (n: number | undefined, total: number | undefined) => (n && total ? `${n} of ${total}` : null);
/** The words that name it, without one already inside another ("gas" in "smell of gas"). */
const words = (anyOf: readonly string[]) => anyOf.filter((w) => !anyOf.some((o) => o !== w && o.toLowerCase().includes(w.toLowerCase())));
const ruleTitle = (c: Extract<Condition, { kind: "guest_says" }>) => (c.line ? c.line.split(":")[0]!.trim() : `The guest mentions ${words(c.anyOf).slice(0, 2).join(" or ")}`);
/** A condition as the page says it: "the next guest arrives within 48 h". */
const when = (c: Condition) => (c.kind === "next_checkin_within" ? `the next guest arrives within ${c.hours} h` : describe(c));

/** The step kinds the catalogue draws for a playbook, in order. */
export function shapeOf(p: Playbook): FlowKind[] {
  const out: FlowKind[] = ["start"];
  if (p.intake.length) out.push("intake");
  if (p.escalateWhen.some((c) => c.kind === "guest_says") || p.danger) out.push("rule");
  if (p.answers?.length) out.push("answer");
  if (p.selfServe) out.push("self_serve");
  if (p.decision) out.push("decision");
  if (p.goesTo?.some((g) => g.when.kind === "self_serve_failed")) out.push("handover");
  if (p.tickets.some((t) => !t.when)) out.push("ticket");
  if (p.papers?.length) out.push("paper");
  if (p.stayChange) out.push("stay_change");
  if (p.tickets.some((t) => t.when)) out.push("follow_up");
  return out;
}

/** "The guest says “The water is cold”": what starts it, for a catalogue row the design does not word. */
export function startsWhen(p: Playbook): string {
  if (p.start?.event === "checked_out") return "A guest checks out";
  if (p.saying) return `The guest says “${p.saying}”`;
  return `The guest mentions ${p.signals.slice(0, 2).join(" or ") || p.title.toLowerCase()}`;
}

/** A tip that speaks about this step (shares a long word with it), else none. */
function tipFor(p: Playbook, text: string): string | null {
  const ws = new Set((text.toLowerCase().match(/[a-zäöüß]{5,}/g) ?? []).filter((w) => !["guest", "there", "their", "which", "steps"].includes(w)));
  return p.staffTips.find((t) => (t.toLowerCase().match(/[a-zäöüß]{5,}/g) ?? []).some((w) => ws.has(w))) ?? null;
}

export function flowOf(p: Playbook, stats?: FlowStats, vars: Record<string, unknown> = {}, cases?: number | null): PlaybookFlow {
  const L = p.labels ?? {};
  // `{onDuty}`: who joins when a guest asks for a person (the console passes the colleague on duty).
  // `{lead}`: the lead's first name, dropped with its brackets when unknown.
  const onDuty = typeof vars.onDuty === "string" && vars.onDuty ? vars.onDuty : "a colleague";
  const lead = typeof vars.lead === "string" && vars.lead ? vars.lead : null;
  const people = (s: string) => fill(lead ? s : s.replace(/\s*\(\{lead\}\)/g, ""), { onDuty, lead });
  const label = (key: string, fallback: string) => (L[key] !== undefined ? people(L[key]!) : fallback);
  const nodes: FlowNode[] = [];
  const ends: FlowEnd[] = [];
  const comms = p.guestComms;
  const example = (line: string | null | undefined) => (line ? fill(line, { ...EXAMPLE, ...vars }) : null);
  const stepStats = (key: string) => stats?.steps?.[key] ?? (key === "self_serve" && stats ? { total: stats.total, worked: stats.worked, failed: stats.stillNotWorking, person: stats.askedForPerson } : undefined);
  const outcomesOf = (key: string, worked: string, failed: string, person: string): FlowNode["outcomes"] => {
    const s = stepStats(key);
    return [
      { label: label(`${key}.worked`, worked), arrow: "→" as const, count: of(s?.worked, s?.total) },
      { label: label(`${key}.failed`, failed), arrow: "↓" as const, count: num(s?.failed) },
      { label: label(`${key}.person`, person), arrow: "↓" as const, count: num(s?.person) },
    ].filter((o) => o.label !== "");
  };
  const push = (n: FlowNode) => {
    nodes.push({ ...n, label: label(`${n.key}.label`, n.label), title: label(`${n.key}.title`, n.title), lines: L[`${n.key}.lines`] !== undefined ? L[`${n.key}.lines`]!.split(" | ").filter(Boolean) : n.lines });
    for (const x of p.extraSteps ?? []) if (x.after === n.key) push({ key: x.key, kind: x.kind, lane: x.kind === "rule" ? "fixie" : "team", label: x.label, title: x.title, lines: x.lines.map((l) => example(l)!), outcomes: [], detail: { kicker: x.label, heading: x.title, facts: [], guestReads: null, staffTip: null } });
  };

  // Start.
  const hears = L["start.hears"] ? L["start.hears"].split(", ") : p.signals.slice(0, 7);
  const more = p.signals.length - hears.length;
  push({
    key: "start",
    kind: "start",
    lane: "guest",
    label: p.start ? "Start · an event" : ["repair", "safety", "handover"].includes(p.group ?? "repair") ? "Start · the guest reports" : "Start · the guest asks",
    title: p.start ? "A guest checks out" : p.saying ? `"${p.saying}"` : p.title,
    lines: p.signals.length ? [`Fixie hears: ${hears.join(", ")}${more > 0 ? ` … *+${more}*` : ""}`] : [],
    outcomes: [],
    detail: { kicker: p.start ? "Start · an event" : "Start", heading: p.start ? "Starts when a guest checks out" : "What starts it", facts: p.signals.length ? [{ label: "Fixie hears", value: p.signals.join(", ") }] : [], guestReads: p.start ? null : comms.acknowledge, staffTip: p.staffTips[p.staffTips.length - 1] ?? null },
  });

  if (p.intake.length) {
    push({
      key: "intake",
      kind: "intake",
      lane: "fixie",
      label: `Fixie asks first · ${plural(p.intake.length, "question")}`,
      title: p.intake.map((q) => q.short ?? q.question).join(" "),
      lines: [],
      outcomes: [],
      detail: { kicker: "Fixie asks first", heading: `${plural(p.intake.length, "question")} before anything else`, facts: p.intake.map((q) => ({ label: q.required ? "Required" : "Optional", value: q.question })), guestReads: p.intake.map((q) => q.question).join(" "), staffTip: null },
    });
  }

  // The rules before the steps: a guest's words that skip the steps, hand over at once, or go elsewhere.
  const rules = p.escalateWhen.flatMap((c) => (c.kind === "guest_says" ? [c] : []));
  rules.forEach((c, i) => {
    const goes = p.goesTo?.find((g) => g.when.kind === "guest_says" && g.when.anyOf.some((w) => c.anyOf.includes(w)));
    const key = i === 0 ? "rules" : `rules:${i}`;
    const effect = goes ? `→ ${goes.title ?? cap(goes.why)}` : c.skipsSelfHelp ? `↓ Skip ${p.selfServe?.fallbackSteps.some((x) => /\breset\b/i.test(x)) ? "the reset" : "the steps"}. Straight to the job.` : c.line?.includes(":") ? `→ ${cap(c.line.split(":").slice(1).join(":").trim())}` : "↓ No steps. Straight to the job.";
    push({
      key,
      kind: "rule",
      lane: "fixie",
      label: "Rule · before the steps",
      title: ruleTitle(c),
      lines: [effect],
      outcomes: [],
      detail: { kicker: "Rule · before the steps", heading: ruleTitle(c), facts: [{ label: "When the guest says", value: c.anyOf.join(", ") }, { label: "Then", value: effect.slice(2) }], guestReads: comms.escalated, staffTip: tipFor(p, c.anyOf.join(" ")) },
    });
  });

  if (p.answers?.length) {
    push({
      key: "answers",
      kind: "answer",
      lane: "fixie",
      label: "Fixie answers · from the stay",
      title: cap(p.answers.map((a) => FACT[a]?.title ?? a).join(", ")),
      lines: [],
      outcomes: outcomesOf("answers", "Got the answer", "It does not help", "Asks for a person"),
      detail: {
        kicker: "Fixie answers · from the stay",
        heading: "What Fixie tells the guest, and when",
        factsHead: ["From the stay", "Given"],
        facts: p.answers.map((a) => ({ label: FACT[a]?.row ?? a, value: FACT[a]?.when ?? "" })),
        guestReads: example(L["answers.reads"] ?? comms.selfServeIntro ?? comms.acknowledge),
        staffTip: tipFor(p, "code phone chat"),
      },
    });
  }

  if (p.selfServe) {
    const s = p.selfServe;
    const st = stepStats("self_serve");
    const base = `The guest tries · ${plural(s.fallbackSteps.length, "step")}, ${plural(s.maxRounds, "round")}`;
    const outcomes = outcomesOf("self_serve", "Worked", "Still not working", "Asks for a person");
    push({
      key: "self_serve",
      kind: "self_serve",
      lane: "guest",
      label: `${base}${s.appliance ? " · the apartment's own steps first" : ""}`,
      title: s.summary ?? cap(s.fallbackSteps.slice(0, 4).map(shortStep).join(", ")),
      lines: [],
      outcomes,
      detail: {
        kicker: base,
        heading: "What the guest can try alone",
        facts: s.fallbackSteps.map((step, i) => ({ label: String(i + 1), value: step })),
        note: s.appliance ? `The apartment's own ${s.appliance.replace(/_/g, " ")} steps win when it has them.` : null,
        outcomes: st
          ? [
              { label: outcomes[0]!.label, value: `${of(st.worked, st.total) ?? "—"} · ends: ${END_LABEL.fixed_confirmed.toLowerCase()}` },
              { label: outcomes[1]!.label, value: `${st.failed || "—"} · opens the job` },
              // The detail says who joins in the value; its label is the way out alone.
              ...(outcomes[2] ? [{ label: outcomes[2].label.split(" · ")[0]!, value: `${st.person || "—"} · ${onDuty} joins, opens the job` }] : []),
            ]
          : undefined,
        guestReads: comms.selfServeIntro ?? null,
        staffTip: null,
      },
    });
  }

  if (p.decision) {
    const d = p.decision;
    const what = p.papers?.includes("compensation") ? "Refund or not, and how much" : p.stayChange === "move" ? "Move or not, and where" : p.stayChange ? "Yes or no, and the new dates" : "Yes or no";
    const limit = d.limitEur ? `€${d.limitEur}` : "the manager's limit";
    const who = `${d.by === "lead" ? "A lead" : `Up to *${limit}* the person on duty`}${d.aboveTo ? " · above that *the lead*" : ""}`;
    const endsHere = (p.ends ?? []).filter((e) => e === "refund_sent" || e === "no_refund" || e === "moved" || e === "extended").map((e) => END_LABEL[e]);
    push({
      key: "decision",
      kind: "decision",
      lane: "team",
      label: `A person decides · within ${duration(d.dueMinutes)}`,
      title: what,
      lines: [who],
      outcomes: [],
      detail: {
        kicker: "A person decides",
        heading: what,
        facts: [
          { label: "Who decides", value: label("decision.who", d.by === "lead" ? "A lead" : `The person on duty, up to ${limit}`) },
          ...(d.aboveTo ? [{ label: `Above ${limit}`, value: label("decision.above", "The lead") }] : []),
          { label: "Within", value: `${duration(d.dueMinutes)}, then it shows as late on the board` },
          ...(L["decision.sees"] ? [{ label: "They see", value: L["decision.sees"] }] : []),
          ...(endsHere.length ? [{ label: "Can end in", value: endsHere.join(" · ") }] : []),
        ],
        guestReads: example(d.guestLines.waiting),
        guestReadsAfter: example(d.guestLines.yes),
        staffTip: tipFor(p, "refund limit lead decides"),
      },
    });
  }

  // A hand-over to another playbook when the steps do not help (Getting in → Locked out).
  for (const g of (p.goesTo ?? []).filter((x) => x.when.kind === "self_serve_failed")) {
    push({
      key: "handover",
      kind: "handover",
      lane: "fixie",
      label: "Goes to another playbook",
      title: g.title ?? cap(g.why),
      lines: [],
      outcomes: [],
      detail: { kicker: "Goes to another playbook", heading: g.title ?? cap(g.why), facts: [{ label: "When", value: g.why }], guestReads: comms.escalated, staffTip: null },
    });
  }

  for (const t of p.tickets.filter((x) => !x.when)) {
    const field = t.team !== "guest_communication";
    push({
      key: t.id,
      kind: "ticket",
      lane: "team",
      label: t.guestFacing ? "Job · the guest waits for this" : "Job",
      title: templateTitle(t, vars),
      lines: [
        t.visit
          ? `*${TEAM_LABEL[t.team]}* · visit: *book a visit*`
          : `*${TEAM_LABEL[t.team]}* · within *${duration(t.slaMinutes)}* · priority *${PRIORITY[t.priority]}*${t.guestFacing && field ? ` · visit *as soon as possible*, ${t.team === "property_management" ? "the technician" : "the colleague"} gives a time` : ""}`,
      ],
      outcomes: [],
      detail: {
        kicker: t.guestFacing ? "Job · the guest waits for this" : "Job",
        heading: templateTitle(t, vars),
        facts: [
          { label: "Team", value: TEAM_LABEL[t.team] },
          { label: "Due", value: `within ${duration(t.slaMinutes)}` },
          { label: "Priority", value: PRIORITY[t.priority] },
          ...(t.visit ? [{ label: "Visit", value: "Booked with the guest" }] : t.guestFacing && field ? [{ label: "Visit", value: `As soon as possible · ${t.team === "property_management" ? "the technician" : "the colleague"} gives a time` }] : []),
          { label: "For", value: t.scope === "reservation" ? (t.widenBeforeArrival ? "this stay; becomes the apartment's when the next guest arrives within 48 h" : "this stay") : t.scope === "unit" ? "the apartment" : "the building" },
        ],
        guestReads: t.guestFacing ? example([comms.escalated, comms.ticketAcknowledged, comms.etaSet].join(" → ")) : null,
        staffTip: tipFor(p, `${t.title} ${t.description}`),
      },
    });
    // A job that books a time with the guest: Fixie offers times in the chat.
    if (t.visit) {
      const v = t.visit;
      const entry = { never: "never enters alone", ask: "asks before entering", key: "enters with the key" }[v.entry];
      push({
        key: visitKey(t.id),
        kind: "visit",
        lane: "fixie",
        label: "Book a visit",
        title: `Fixie offers ${v.offer} times in the chat`,
        lines: [`${duration(v.minutes)} · ${v.within === "stay" ? "during the stay" : "before the next arrival"} · ${entry}`],
        outcomes: [],
        detail: {
          kicker: `Book a visit · for the job "${t.name ?? templateTitle(t, vars)}"`,
          heading: "How Fixie finds a time with the guest",
          facts: [
            { label: "How long", value: duration(v.minutes) },
            { label: "Times to offer", value: String(v.offer) },
            { label: "Must happen", value: v.within === "stay" ? "During the guest's stay" : "Before the next arrival" },
          ],
          guestReads: v.guestLines.offer,
          staffTip: null,
        },
      });
    }
  }

  if (p.papers?.length) {
    const refund = p.papers.includes("compensation");
    push({
      key: "papers",
      kind: "paper",
      lane: "team",
      label: "Paper sent · Fixie writes, the person sends",
      title: p.papers.map((k) => PAPER_LABEL[k] ?? k.replace(/_/g, " ")).join(" · "),
      lines: refund ? ["The amount the person set · posted in the guest's chat"] : [],
      outcomes: [],
      detail: { kicker: "Paper sent", heading: "The papers it sends", facts: p.papers.map((k) => ({ label: "Paper", value: PAPER_LABEL[k] ?? k })), guestReads: example(p.decision?.guestLines.yes ?? null), staffTip: null },
    });
  }

  if (p.stayChange) {
    push({
      key: "stay_change",
      kind: "stay_change",
      lane: "team",
      label: "Change to the stay",
      title: p.stayChange === "move" ? "Move to another apartment" : p.stayChange === "extend" ? "More nights" : "New dates",
      lines: [],
      outcomes: [],
      detail: { kicker: "Change to the stay", heading: "Change to the stay", facts: [], guestReads: example(p.decision?.guestLines.yes ?? null), staffTip: null },
    });
  }

  for (const t of p.tickets.filter((x) => !!x.when)) {
    push({
      key: t.id,
      kind: "follow_up",
      lane: "team",
      label: `Follow-up · only if ${when(t.when!)}`,
      title: templateTitle(t, vars),
      lines: [`*${TEAM_LABEL[t.team]}*${t.dueBeforeNextArrivalMinutes !== undefined ? ` · due ${duration(t.dueBeforeNextArrivalMinutes)} before check-in` : ` · within ${duration(t.slaMinutes)}`} · the guest does not see it`],
      outcomes: [],
      detail: { kicker: "Follow-up", heading: templateTitle(t, vars), facts: [{ label: "Only when", value: when(t.when!) }, { label: "Team", value: TEAM_LABEL[t.team] }], guestReads: null, staffTip: tipFor(p, `${t.title} ${t.description}`) },
    });
  }

  // Where each end branches from: the playbook's own placement, else the template's.
  const end = (kind: EndKind, from: string, text?: string) => {
    if (!p.ends?.includes(kind) || !nodes.some((n) => n.key === from)) return;
    const key = `${kind}@${from}`;
    if (ends.some((e) => e.key === key)) return;
    // The emergency's own word beside it ("gas"): the shortest danger word the rule listens for.
    const danger = kind === "emergency" ? ([...(rules[0]?.anyOf ?? [])].filter((w) => /gas|leak|fire|smoke/i.test(w)).sort((x, y) => x.length - y.length)[0] ?? null) : null;
    ends.push({ key, kind, label: text ?? L[`end.${kind}`] ?? END_LABEL[kind], from, count: num(stats?.ends[key]) ?? danger });
  };
  if (p.endsAt?.length) {
    for (const e of p.endsAt) end(e.kind, e.from, e.label);
  } else {
    const job = (p.tickets.find((t) => !t.when && t.guestFacing) ?? p.tickets.find((t) => !t.when))?.id;
    end("emergency", nodes.find((n) => n.kind === "rule")?.key ?? "");
    if (p.selfServe) end("fixed_confirmed", "self_serve");
    // A job that books a visit ends after the visit: done, or no time fits and a person takes over.
    for (const t of p.tickets.filter((x) => !x.when && x.visit)) {
      end("visit_done", visitKey(t.id));
      end("handed_to_person", visitKey(t.id), "No time fits → a person");
    }
    if (job) for (const k of ["fixed_confirmed", "visit_done", "moved", "refund_sent", "quiet_again", "ready_next_guest"] as const) end(k, job);
    if (p.papers?.length) for (const k of ["refund_sent", "no_refund", "paper_sent"] as const) end(k, "papers");
    if (p.stayChange) for (const k of ["moved", "extended"] as const) end(k, "stay_change");
    if (p.decision && !p.papers?.length && !p.stayChange) for (const k of ["no_refund", "extended"] as const) end(k, "decision");
    end("answered", p.answers?.length ? "answers" : rules.length ? "rules" : p.decision ? "decision" : "intake");
    for (const g of p.goesTo ?? []) end("goes_to", g.when.kind === "self_serve_failed" ? "handover" : (nodes.find((n) => n.kind === "rule" && n.lines[0]?.includes(g.title ?? cap(g.why)))?.key ?? "rules"), `Goes to: ${g.title ?? g.why}`);
    for (const t of p.tickets.filter((x) => !!x.when)) end("checked", t.id);
  }

  const about = p.about ? (cases === null || cases === undefined ? p.about.replace(/\s*Used in \{cases\}[^.]*\./, "") : p.about.replace("{cases}", String(cases))) : null;
  return { id: p.id, title: p.title, group: p.group ?? "repair", about, nodes, ends };
}

/**
 * Counts for a flow from closed cases' traces (`PlaybookProgress`): how often the steps worked,
 * did not, or the guest asked for a person, and how the cases ended.
 */
export function flowStats(traces: readonly { stages: readonly { kind: string; key: string; state: string; detail: string }[]; jobs: readonly { templateId: string; opened: boolean }[] }[]): FlowStats {
  const s: FlowStats = { total: traces.length, worked: 0, stillNotWorking: 0, askedForPerson: 0, ends: {} };
  const add = (k: string) => (s.ends[k] = (s.ends[k] ?? 0) + 1);
  for (const t of traces) {
    const self = t.stages.find((x) => x.kind === "self_serve");
    const confirm = t.stages.find((x) => x.kind === "confirm");
    if (self?.detail.includes("it worked")) {
      s.worked++;
      if (confirm?.state === "done") add("fixed_confirmed@self_serve");
      continue;
    }
    if (self?.detail.includes("asked for a person")) s.askedForPerson++;
    else if (self?.state === "done") s.stillNotWorking++;
    const waited = t.jobs.find((j) => j.opened);
    if (confirm?.state === "done" && waited) add(`${/moved/.test(confirm.detail) ? "moved" : "fixed_confirmed"}@${waited.templateId}`);
    for (const f of t.stages.filter((x) => x.kind === "follow_up" && x.state === "done")) add(`checked@${f.key}`);
  }
  return s;
}

/**
 * Where a trace's stage (`traceOf`'s `PlaybookProgress.stages[].key`) stands on the flow, so the
 * case's Work page can link to the step: `intake`, `rules`, `self_serve` and each job's template id are
 * the same key on both. Two trace stages are not steps of the flow: "handover" is the flow's hand-over
 * step when it has one (a playbook that goes to another), else the first job it opens; "confirm" is the
 * flow's first "Fixed and confirmed" end. Null when the flow has no such step.
 */
export function flowKeyOf(flow: Pick<PlaybookFlow, "nodes" | "ends">, traceKey: string): string | null {
  if (flow.nodes.some((n) => n.key === traceKey)) return traceKey;
  if (traceKey === "handover") return flow.nodes.find((n) => n.kind === "handover")?.key ?? flow.nodes.find((n) => n.kind === "ticket")?.key ?? null;
  if (traceKey === "confirm") return flow.ends.find((e) => e.kind === "fixed_confirmed")?.key ?? null;
  return null;
}
