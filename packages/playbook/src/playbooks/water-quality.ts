import type { Playbook } from "../types.js";

/**
 * Dirty, brown, rusty or cloudy tap water: a water problem, never a cleaning complaint. One
 * step the guest can try (the cold tap run for a minute: rust stirred up in the pipes often clears),
 * then a technician. Water coming from where it must not (a ceiling, a wall) is the water danger, not this.
 */
export const waterQuality: Playbook = {
  id: "water_quality",
  title: "Dirty tap water",
  problemOf: "apartment",
  repairedThing: "the water",
  category: "utilities",
  group: "repair",
  saying: "The water is brown",
  ends: ["fixed_confirmed", "moved", "refund_sent"],
  // Whole words after `normaliseForSignals` (accents dropped: written here without them). Longer than the
  // cleaning playbook's "dirty" / "schmutzig" / "sporca", so the longest
  // signal finds this one (and the cleaning playbook steps aside for dirty water).
  signals: [
    "brown water",
    "dirty water",
    "rusty water",
    "murky water",
    "cloudy water",
    "water is brown",
    "water is dirty",
    "water is rusty",
    "water is cloudy",
    // German
    "braunes wasser",
    "rostiges wasser",
    "trübes wasser",
    "wasser ist braun",
    "wasser ist trüb",
    "wasser ist rostig",
    "leitungswasser ist braun",
    "leitungswasser ist trüb",
    // French
    "eau marron",
    "eau sale",
    "eau trouble",
    "eau rouillee",
    "eau est marron",
    "eau est sale",
    // Spanish
    "agua sucia",
    "agua marron",
    "agua turbia",
    "agua esta sucia",
    "agua esta marron",
    // Italian
    "acqua sporca",
    "acqua marrone",
    "acqua torbida",
    "acqua e sporca",
    "acqua e marrone",
    // Dutch
    "bruin water",
    "vies water",
    "water is bruin",
    // Polish
    "brudna woda",
  ],
  defaultSeverity: "medium",
  intake: [
    { key: "taps", question: "Which taps: the kitchen, the bathroom, or all of them?", required: true, short: "Which taps?" },
    { key: "since", question: "Since when?", required: false, short: "Since when?" },
  ],
  selfServe: {
    fallbackSteps: ["Let the cold tap run for a minute.", "Is the water clear now?"],
    maxRounds: 1,
    summary: "Let the cold tap run for a minute",
  },
  escalateWhen: [{ kind: "self_serve_failed" }, { kind: "guest_requests_human" }],
  tickets: [
    {
      id: "check_water",
      widenBeforeArrival: true,
      team: "property_management",
      title: "Dirty tap water at {unit.code}",
      description: "Guest reports dirty or brown tap water; it stayed after the cold tap ran for a minute. Check the pipes and the building's supply.",
      priority: "p2",
      slaMinutes: 4 * 60,
      scope: "reservation",
      guestFacing: true,
    },
  ],
  guestComms: {
    paperStatement: "The tap water in the apartment was not clean.",
    acknowledge: "Sorry about that. Please don't drink it for now.",
    selfServeIntro: "One thing first, it often clears it.",
    escalated: "Thanks for trying. I've asked for a technician to check the water. Until then, please don't drink it. I'll tell you here as soon as someone is on the way.",
    ticketAcknowledged: "A technician has taken your case.",
    etaSet: "The technician expects to arrive around {eta}.",
    resolvedCheck: "Is the water clear now?",
    confirmYes: "Yes, it's clear",
    confirmNo: "No, still not clear",
  },
  staffTips: [
    "Ask whether the neighbours have it too: then it is the building's supply, and Building services takes it.",
    "Bottled water for the guest until it is checked.",
  ],
};
