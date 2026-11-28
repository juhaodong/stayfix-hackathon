import type { Playbook } from "../types.js";

/**
 * A guest asks for money back. At runtime it is the catch-all with a
 * money hand-over; this workflow describes it: a person decides, Fixie writes the refund, the person sends it.
 */
export const refundRequest: Playbook = {
  id: "refund_request",
  title: "Refund request",
  problemOf: "stay",
  category: "billing",
  group: "money",
  saying: "I'd like some money back",
  about: "Money · when a guest asks for money back. Used in {cases} cases in the last 30 days.",
  labels: {
    "start.hears": "refund, money back, compensation, Erstattung, Geld zurück",
    "rules.label": "Rule",
    "rules.lines": "→ Fixie explains where to ask",
    "decision.lines": "Up to *€100* the person on duty · above that *the guest support lead*",
    "decision.who": "The person on duty in guest support, up to €100",
    "decision.above": "The guest support lead ({lead})",
    "decision.sees": "The guest's words, the nights, the case's facts, what the guest paid",
    // The lanes.
    "lane.recognises.line": "refund, Erstattung …",
    "lane.intake.title": "What happened? Which nights?",
    "lane.intake.line": "",
    "lane.intake_g.title": "\"No hot water, 2 nights\"",
    "lane.rules.title": "Platform booking? A case in the stay?",
    "lane.rules.line": "",
    "lane.decision.title": "Refund or not, how much",
    "lane.decision.line": "≤ €100 on duty · above: lead",
    "lane.decision_g.title": "\"A colleague will look today\"",
    "lane.papers_g.title": "\"We've refunded €48\"",
    "lane.end.answered": "Ask the platform",
    "lane.wire.rules.decision": "case attached",
    "lane.wire.decision.decision_g": "guest told",
    "lane.wire.rules.end:answered:fixie": "booked on a platform that refunds itself · {count}",
    "lane.wire.decision.end:no_refund:team": "no · reason told · {count}",
  },
  endsAt: [
    { kind: "answered", from: "rules", label: "Answered: ask the platform" },
    { kind: "refund_sent", from: "papers" },
    { kind: "no_refund", from: "papers" },
  ],
  extraSteps: [{ after: "rules", key: "case_facts", kind: "rule", label: "Rule", title: "The stay had a case", lines: ["Fixie attaches it: *{case}*"] }],
  catalogueOnly: true,
  signals: ["refund", "money back", "compensation", "erstattung", "geld zurück"],
  defaultSeverity: "medium",
  intake: [
    { key: "what_happened", question: "What happened?", required: true },
    { key: "nights", question: "Which nights were affected?", required: true, short: "Which nights?" },
  ],
  escalateWhen: [
    { kind: "guest_says", anyOf: ["booking.com", "airbnb", "expedia"], line: "Booked on a platform that handles refunds itself: Fixie explains where to ask" },
    { kind: "always" },
  ],
  decision: {
    by: "on_duty",
    limitEur: 100,
    aboveTo: "lead",
    dueMinutes: 24 * 60,
    guestLines: {
      waiting: "Thanks for telling me. A colleague who decides refunds will look at this today, and you'll hear from us here.",
      yes: "We've refunded {amount} to the card you paid with. It can take 5 to 10 days to show.",
      no: "We looked at this carefully and cannot offer a refund this time. Here is why: {reason}",
    },
  },
  papers: ["compensation"],
  tickets: [],
  ends: ["refund_sent", "no_refund", "answered"],
  guestComms: {
    paperStatement: "You asked for a refund for your stay.",
    acknowledge: "I'm sorry this stay was not what it should be. Let me pass this on.",
    escalated: "Thanks for telling me. A colleague who decides refunds will look at this today, and you'll hear from us here.",
    ticketAcknowledged: "A colleague is looking at your request.",
    etaSet: "You'll hear from us by {eta}.",
    resolvedCheck: "Is there anything else I can help with?",
  },
  staffTips: [
    "Look at the case first: a refund for hours without hot water is usually part of one night, not the whole stay.",
    "Up to the manager's limit the person on duty decides alone; above it a lead decides, with one sentence why.",
  ],
};
