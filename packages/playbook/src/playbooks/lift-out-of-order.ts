import type { Playbook } from "../types.js";

export const liftOutOfOrder: Playbook = {
  id: "lift_out_of_order",
  title: "Lift out of order",
  problemOf: "apartment",
  repairedThing: "the lift",
  category: "amenities",
  group: "repair",
  saying: "The lift is stuck",
  ends: ["fixed_confirmed", "handed_to_person"],
  signals: ["lift", "elevator", "aufzug", "stairs", "stuck"],
  defaultSeverity: "medium",
  intake: [
    { key: "stuck", question: "Is anyone stuck inside the lift?", required: true },
    { key: "luggage", question: "Do you have heavy luggage or someone who can't take the stairs?", required: false },
  ],
  escalateWhen: [{ kind: "always" }],
  tickets: [
    {
      id: "lift_vendor",
      team: "property_management",
      title: "Lift out of order at {unit.code}'s building",
      description: "Reported by a guest. Call the lift company and post the expected repair time.",
      priority: "p2",
      slaMinutes: 4 * 60,
      scope: "building",
    },
    {
      id: "luggage_help",
      team: "property_management",
      title: "Help with luggage at {unit.code}",
      description: "The lift is down; the guest needs a hand with luggage.",
      priority: "p3",
      slaMinutes: 3 * 60,
      scope: "reservation",
      guestFacing: true,
      when: { kind: "guest_says", anyOf: ["luggage", "suitcase", "wheelchair", "pram", "stroller"] },
    },
  ],
  guestComms: {
    paperStatement: "The lift in your building was out of order.",
    acknowledge: "Sorry about the lift — that's a pain with luggage.",
    escalated: "I've reported it to the lift company. If you need a hand with bags, tell me when.",
    ticketAcknowledged: "A colleague has taken this on and will help you with your bags. I'll tell you here when they are on the way.",
    etaSet: "They'll be there around {eta}.",
    resolvedCheck: "Did that work out?",
  },
  staffTips: [
    "Someone stuck inside → emergency number on the lift panel first, then everything else.",
    "One ticket for the whole building: check other guests checking in or out today.",
  ],
};
