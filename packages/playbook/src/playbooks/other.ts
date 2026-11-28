import type { Playbook } from "../types.js";

/** Anything no other playbook covers: a person reads the conversation and decides. */
export const other: Playbook = {
  id: "other",
  title: "Something else",
  problemOf: "stay",
  category: "amenities",
  group: "handover",
  saying: "I need help with something",
  ends: ["handed_to_person", "answered"],
  signals: [],
  defaultSeverity: "medium",
  intake: [{ key: "what", question: "What's going on?", required: true }],
  escalateWhen: [{ kind: "always" }],
  tickets: [
    {
      id: "human_review",
      team: "guest_communication",
      title: "Guest needs help at {unit.code}: {case.summary}",
      description: "No playbook covers this case. Read the conversation and decide the next step.",
      priority: "p2",
      slaMinutes: 30,
      scope: "reservation",
    },
  ],
  guestComms: {
    paperStatement: "You reported a problem with the apartment.",
    acknowledge: "Thanks for letting us know.",
    escalated: "I've passed this to a colleague. I'll tell you here as soon as someone has it.",
    ticketAcknowledged: "A colleague is looking into it.",
    etaSet: "Someone will be with you around {eta}.",
    resolvedCheck: "Is everything sorted now?",
  },
  staffTips: ["Consider whether this should become a playbook."],
};
