import { applianceLabel, TEAM_ROLE, type Playbook, type TicketTemplate } from "@stayfix/playbook";
import type { ChangePattern, NewPattern } from "./finders.js";

/**
 * Drafts written from a finding by templates. `headline`, `finding` and `summary` always come from
 * here, filled with numbers computed from the cases: counts are facts, the same rule as every other
 * sentence the console shows about cases. No guest sentence is ever copied into a draft. A model may
 * only reword the body of a new playbook (writer.ts).
 */
export interface Draft {
  playbookId: string;
  playbookTitle: string;
  headline: string;
  finding: string;
  summary: string;
  draft: Playbook;
}

/** What a proposal was written from, kept with it so it can be written again on a newer version. */
export type Basis = { kind: "new"; pattern: NewPattern } | { kind: "change"; pattern: ChangePattern };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 40);

/**
 * Playbooks Fixie knows how to write, used only when the cases themselves show it: the fix people
 * told the guest in the cases solved in the chat is the template's (`fix`), not just the keyword.
 */
const KNOWN: { keyword: string; fix: string; draft: (p: NewPattern) => Draft }[] = [
  {
    keyword: "hob",
    fix: "child lock",
    draft: (p) => {
      const n = p.caseIds.length;
      const lock = p.fix!.caseIds.length;
      const visits = p.visited.length;
      return {
        playbookId: "hob_wont_turn_on",
        playbookTitle: "Hob will not turn on",
        headline: `${n} guests had the same problem this month`,
        finding: `In ${lock} of ${n} cases the child lock was on.`,
        summary: [
          `The guest fixed it${p.minutesInChat !== null && p.minutesInChat <= 15 ? " in a minute" : ""} once someone told them how.`,
          visits ? `The other ${plural(visits, "case")} needed an electrician.` : null,
          "Publish it and Fixie handles the next one alone.",
        ]
          .filter(Boolean)
          .join(" "),
        draft: {
          id: "hob_wont_turn_on",
          title: "Hob will not turn on",
          category: "amenities",
          signals: ["hob", "stove", "cooktop", "induction", "kochfeld", "herd"],
          defaultSeverity: "medium",
          intake: [
            { key: "lock_symbol", question: "Does the display show a key symbol or the letter L?", required: true },
            { key: "kitchen_power", question: "Do other things in the kitchen have power?", required: true },
          ],
          selfServe: {
            fallbackSteps: ["Hold the key symbol for 4 seconds until it beeps.", "Then turn on a ring."],
            maxRounds: 1,
          },
          escalateWhen: [
            { kind: "self_serve_failed" },
            { kind: "guest_requests_human" },
            { kind: "guest_says", anyOf: ["no power", "fuse", "smell of burning", "sparks", "smoke"], line: "Nothing else in the kitchen has power, or the guest smells burning." },
          ],
          tickets: [
            {
              id: "fix_hob",
              team: "property_management",
              title: "Hob will not turn on at {unit.code}",
              description: "The child lock was not the cause. Check the hob and its fuse; it may need an electrician.",
              priority: "p2",
              slaMinutes: 240,
              scope: "reservation",
              guestFacing: true,
              widenBeforeArrival: true,
            },
          ],
          guestComms: {
            paperStatement: "The hob in the apartment did not work.",
            acknowledge: "Sorry the hob isn't working. Let's get it going.",
            selfServeIntro: "Most of the time the child lock is on. Switching it off takes a minute.",
            escalated: "Thanks for trying. I've asked a technician to come and look at the hob.",
            ticketAcknowledged: "A technician has taken your case.",
            etaSet: "The technician expects to arrive around {eta}.",
            resolvedCheck: "The technician marked the hob as fixed. Does it work now?",
          },
          staffTips: [
            `In ${lock} of ${n} cases the child lock was on: ask about the key symbol first.`,
            "Smell of burning or sparks: the guest switches the hob off at the fuse box and does not use it.",
          ],
        },
      };
    },
  },
];

/** A new playbook from a pattern of "anything else" cases. */
export function draftNew(p: NewPattern): Draft {
  const known = KNOWN.find((k) => k.keyword === p.keyword && p.fix?.phrase === k.fix);
  if (known) return known.draft(p);
  // Nothing written for this kind of problem yet: a first draft from the shared words only, for a
  // person to edit. A person reads each case; the team that went most often follows.
  const n = p.caseIds.length;
  const topic = [p.keyword, ...p.shared.slice(0, 2)];
  const title = capitalise(topic.join(", "));
  const id = slug(topic.slice(0, 2).join("_"));
  const team = p.visitTeam;
  const ticket: TicketTemplate = team
    ? { id: `fix_${slug(p.keyword)}`, team, title: `${title} at {unit.code}`, description: "Learned from earlier cases. Read the conversation first.", priority: "p2", slaMinutes: 240, scope: "reservation", guestFacing: true }
    : { id: "human_review", team: "guest_communication", title: `${title} at {unit.code}`, description: "Learned from earlier cases. Read the conversation and answer the guest.", priority: "p2", slaMinutes: 30, scope: "reservation" };
  return {
    playbookId: id,
    playbookTitle: title,
    headline: `${n} guests had the same problem this month`,
    finding: `In ${p.solvedInChat.length} of ${n} cases it was solved in the chat.${team ? ` ${capitalise(plural(p.visited.length, "case"))} needed ${TEAM_ROLE[team]}.` : ""}`,
    summary: "No playbook covers it, so each case was handled by hand. Fixie wrote a first draft from the words the cases share; edit it before you publish.",
    draft: {
      id,
      title,
      category: "amenities",
      signals: topic,
      defaultSeverity: "medium",
      intake: [{ key: "what", question: "What exactly happens, and since when?", required: true }],
      escalateWhen: [{ kind: "always" }],
      tickets: [ticket],
      guestComms: {
        paperStatement: "You reported a problem with the apartment.",
        acknowledge: "Thanks for letting us know.",
        escalated: "I've passed this to a colleague. I'll tell you here as soon as someone has it.",
        ticketAcknowledged: "A colleague is looking into it.",
        etaSet: "Someone will be with you around {eta}.",
        resolvedCheck: "Is everything sorted now?",
      },
      staffTips: p.fix ? [`What helped most often: ${p.fix.phrase}.`] : [],
    },
  };
}

/**
 * A change to a playbook: when the guest says the fact, people take over at once instead of the
 * self-serve steps. Adds an escalation rule (in "People take over when") and, for a display code the
 * intake doesn't ask about yet, the question; nothing existing is removed. Written on `current`, so
 * it can be written again when the playbook changed in between.
 */
export function draftChange(current: Playbook, p: ChangePattern): Draft {
  const appliance = current.selfServe?.appliance;
  const thing = appliance ? `the ${applianceLabel(appliance)}` : "the display";
  const steps = current.selfServe?.fallbackSteps ?? [];
  const what = steps.some((s) => /\breset\b/i.test(s)) ? "the reset" : "the steps";
  // Who the guest waits for once people take over: the core ticket the guest waits for, else the first core one.
  const core = current.tickets.find((t) => !t.when && t.guestFacing) ?? current.tickets.find((t) => !t.when);
  const role = core ? TEAM_ROLE[core.team] : "a colleague";
  const n = p.caseIds.length;
  const all = p.failed.length === n;

  const line = p.isCode ? `${capitalise(thing)} shows ${p.fact}. Send ${role} straight away.` : `The guest mentions “${p.fact}”. Send ${role} straight away.`;
  const hasRule = current.escalateWhen.some((c) => c.kind === "guest_says" && c.anyOf.some((a) => a.toLowerCase() === p.fact.toLowerCase()));
  const asksForCode = current.intake.some((q) => /\bcode\b/i.test(q.question));
  const question = p.isCode && !asksForCode ? [{ key: "display_code", question: `Does ${thing} show a code?`, required: false }] : [];

  return {
    playbookId: current.id,
    playbookTitle: current.title,
    headline: p.isCode ? `${n} guests said ${thing} showed ${p.fact} and ${what} did not help` : `${n} guests mentioned “${p.fact}” and ${what} did not help`,
    finding: [
      `${all ? `In all ${n} cases` : `In ${p.failed.length} of ${n} cases`} where the guest ${p.isCode ? `said ${thing} shows ${p.fact}` : `mentioned “${p.fact}”`}, ${what} did nothing`,
      p.minutesLost ? `, and the guest waited ${p.minutesLost} minutes longer for ${role}.` : ".",
    ].join(""),
    summary: p.isCode ? `Skip ${what} when ${thing} shows ${p.fact}` : `Skip ${what} when the guest mentions “${p.fact}”`,
    draft: {
      ...current,
      intake: [...current.intake, ...question],
      // The rule says it skips the steps: only a rule marked so takes them away from the concierge.
      escalateWhen: hasRule
        ? current.escalateWhen.map((c) => (c.kind === "guest_says" && c.anyOf.some((a) => a.toLowerCase() === p.fact.toLowerCase()) ? { ...c, skipsSelfHelp: true } : c))
        : [...current.escalateWhen, { kind: "guest_says", anyOf: [p.fact], line, skipsSelfHelp: true }],
    },
  };
}

/** The draft for a proposal's basis on the playbook as it is now. */
export function redraft(basis: Basis, current: Playbook | undefined): Draft | null {
  if (basis.kind === "new") return draftNew(basis.pattern);
  return current ? draftChange(current, basis.pattern) : null;
}
