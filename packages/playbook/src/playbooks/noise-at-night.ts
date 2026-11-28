import type { Playbook } from "../types.js";

export const noiseAtNight: Playbook = {
  id: "noise_at_night",
  title: "Noise from neighbours",
  problemOf: "stay",
  category: "noise",
  group: "handover",
  saying: "It is too loud next door",
  ends: ["quiet_again", "moved"],
  signals: ["noise", "loud", "party", "music", "can't sleep", "neighbours", "laut"],
  defaultSeverity: "medium",
  intake: [
    { key: "where", question: "Where is the noise coming from: above, below, next door, or the street?", required: true },
    { key: "since", question: "How long has it been going on?", required: false },
  ],
  escalateWhen: [{ kind: "night", fromHour: 22, toHour: 7 }, { kind: "guest_requests_human" }, { kind: "guest_says", anyOf: ["fight", "police", "threat", "unsafe"] }],
  tickets: [
    {
      id: "noise_visit",
      team: "property_management",
      title: "Noise complaint at {unit.code}",
      description: "Guest can't sleep because of noise. Check with the neighbours or the building manager.",
      priority: "p2",
      slaMinutes: 45,
      scope: "building",
      guestFacing: true,
    },
  ],
  guestComms: {
    paperStatement: "You were kept awake by noise at night.",
    acknowledge: "I'm sorry — that's no way to spend the night.",
    escalated: "I've asked a colleague to look into the noise. I'll tell you here as soon as someone is on the way.",
    ticketAcknowledged: "A colleague has taken this on. I'll tell you here when they are on the way.",
    etaSet: "They'll be there around {eta}.",
    resolvedCheck: "Has it calmed down?",
  },
  staffTips: [
    "If the guest feels unsafe, give them the emergency number first.",
    "Repeat complaints from the same building → raise it with the building manager, not just the neighbour.",
    "Offer earplugs on the next clean.",
  ],
};
