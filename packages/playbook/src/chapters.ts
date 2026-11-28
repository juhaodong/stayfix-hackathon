import type { TeamKind } from "@stayfix/contracts";
import { safetyMessage } from "./danger.js";
import { describe, fill } from "./engine.js";
import type { Condition, Playbook } from "./types.js";

/**
 * A playbook as the console reads it: chapters of plain lines. The api serves them with each
 * playbook, the console draws a draft with the same function, and a proposal's `changes` are these
 * lines, added or gone, so the page can mark them. No sentence about a playbook is composed elsewhere.
 */
export interface PlaybookChapter {
  chapter: string;
  lines: string[];
}

export const CHAPTERS = ["Fixie asks first", "The guest tries", "People take over when", "Work that opens", "Documents Fixie writes", "Do not miss"] as const;

export const TEAM_LABEL: Record<TeamKind, string> = {
  guest_communication: "Guest Communication",
  property_management: "Property Management",
  guest_experience: "Guest Experience",
  central_ops: "Central Ops",
  finops: "FinOps",
  cleaning: "Cleaning",
};

/** Who the guest waits for, as a role: what staff-facing lines say a team sends. */
export const TEAM_ROLE: Record<TeamKind, string> = {
  guest_communication: "a colleague",
  property_management: "a technician",
  guest_experience: "a colleague",
  central_ops: "a colleague",
  finops: "a colleague",
  cleaning: "a cleaner",
};

/** "washing_machine" → "washing machine". */
export const applianceLabel = (kind: string) => kind.replace(/_/g, " ");

const within = (minutes: number) =>
  minutes % 1440 === 0 ? `${minutes / 1440} ${minutes === 1440 ? "day" : "days"}` : minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`;

/** Placeholders read as words in the reference pages: "{unit.code}" is "the apartment". */
const PLAIN = { unit: { code: "the apartment", name: "the apartment" }, case: { summary: "the guest's problem" }, appliance: { model: "the model on file" } };

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const conditionLine = (c: Condition) => (c.kind === "guest_says" && c.line ? c.line : capitalise(describe(c)));

/** What Fixie writes for a case of this playbook (see the documents rules). */
function documents(p: Playbook): string[] {
  const doers = [...new Set(p.tickets.filter((t) => t.team !== "guest_communication").map((t) => TEAM_LABEL[t.team]))];
  return [
    ...(doers.length ? [`A repair order for ${doers.join(" and ")} when they take the work.`] : []),
    "An incident report for the owner when the case closes.",
    ...(p.selfServe?.appliance ? [`A warranty claim if the ${applianceLabel(p.selfServe.appliance)} was serviced in the last 6 months.`] : []),
    ...(p.tickets.some((t) => t.scope === "building") ? ["A notice to every guest in the building."] : []),
    // `insuranceNotice` comes with the documents work; typed here so this compiles before and after it lands.
    ...(p.tickets.some((t) => !!(t as { insuranceNotice?: { title: string; why: string } }).insuranceNotice) ? ["An insurance notice."] : []),
  ];
}

/** What the guest is told to keep safe, as the reference page says it (English), and the emergency numbers. */
function dangerLines(p: Playbook): string[] {
  const d = p.danger!;
  const numbers = Object.entries(d.emergency)
    .map(([country, n]) => `${country}: fire brigade ${n.fire}${n.gas ? `, gas emergency ${n.gas}` : ""}`)
    .join("; ");
  const where = d.appliance ? `(Fixie says where the ${applianceLabel(d.appliance)} is, from the apartment's data.)` : null;
  const safety = safetyMessage(d.texts.en, { fire: "the fire brigade's number", gas: d.texts.en.gasLine ? "the gas emergency number, where there is one" : null, where }, PLAIN);
  return [
    ...safety.split("\n").filter((l) => l.trim()),
    "The same is written by hand in German, French, Spanish and Italian; any other language gets English.",
    `Emergency numbers: ${numbers}.`,
  ];
}

export function playbookChapters(p: Playbook): PlaybookChapter[] {
  const tickets = p.tickets.map((t) => {
    const when = t.when ? `, when ${describe(t.when)}` : "";
    return `${TEAM_LABEL[t.team]}: ${fill(t.title, PLAIN)}, within ${within(t.slaMinutes)}${when}.`;
  });
  return [
    { chapter: CHAPTERS[0], lines: p.intake.map((q) => q.question) },
    // A danger has no steps to try: what the guest is told to do to keep safe, and the number.
    { chapter: CHAPTERS[1], lines: p.danger ? dangerLines(p) : (p.selfServe?.fallbackSteps ?? []) },
    { chapter: CHAPTERS[2], lines: p.escalateWhen.map(conditionLine) },
    { chapter: CHAPTERS[3], lines: tickets },
    { chapter: CHAPTERS[4], lines: documents(p) },
    { chapter: CHAPTERS[5], lines: p.staffTips },
  ];
}

/**
 * Lines new or gone per chapter, from `before` to `after`. Without `before` (a new playbook) every
 * line is new. Chapters with nothing new or gone are left out of a change.
 */
export function diffPlaybooks(before: Playbook | undefined, after: Playbook): { chapter: string; added: string[]; removed: string[] }[] {
  const next = playbookChapters(after);
  if (!before) return next.map((c) => ({ chapter: c.chapter, added: c.lines, removed: [] }));
  const prev = new Map(playbookChapters(before).map((c) => [c.chapter, c.lines]));
  return next
    .map((c) => {
      const old = prev.get(c.chapter) ?? [];
      return { chapter: c.chapter, added: c.lines.filter((l) => !old.includes(l)), removed: old.filter((l) => !c.lines.includes(l)) };
    })
    .filter((c) => c.added.length || c.removed.length);
}
