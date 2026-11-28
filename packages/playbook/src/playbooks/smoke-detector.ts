import type { Playbook } from "../types.js";

/** A smoke detector that chirps or beeps: its battery or the whole unit is at its end. A technician replaces it. */
export const smokeDetector: Playbook = {
  id: "smoke_detector",
  title: "Smoke detector beeping",
  problemOf: "apartment",
  repairedThing: "the smoke detector",
  category: "safety",
  group: "repair",
  saying: "The smoke detector keeps beeping",
  signals: ["smoke detector", "smoke alarm", "rauchmelder", "brandmelder", "détecteur de fumée", "detector de humo", "rilevatore di fumo", "beeping", "chirping", "piept", "piepst"],
  defaultSeverity: "medium",
  intake: [
    { key: "smoke", question: "Is there any smoke or a smell of burning?", required: true, short: "Smoke?" },
    { key: "where", question: "Which room is it in?", required: false, short: "Which room?" },
  ],
  selfServe: {
    fallbackSteps: [
      "If there is smoke or a smell of burning, leave the apartment with everyone and call the fire brigade.",
      "A short beep every minute or so means the detector is at its end; it is not an alarm.",
      "You can twist it off its ceiling mount and keep it outside the bedrooms until it is replaced; please leave the battery in.",
    ],
    maxRounds: 1,
    summary: "Check for smoke, then take the beeping detector off its mount",
  },
  escalateWhen: [{ kind: "on_report" }],
  tickets: [
    {
      id: "replace_detector",
      name: "Replace the smoke detector",
      team: "property_management",
      title: "Replace the beeping smoke detector at {unit.code}",
      description: "A guest reports a smoke detector chirping. Replace the detector (or its battery) before the next guest arrives.",
      priority: "p2",
      slaMinutes: 24 * 60,
      dueBeforeNextArrivalMinutes: 60,
      scope: "unit",
    },
  ],
  ends: ["fixed_confirmed", "handed_to_person"],
  guestComms: {
    paperStatement: "A smoke detector in the apartment kept beeping.",
    acknowledge: "Sorry about the beeping, that is no fun at night.",
    selfServeIntro: "First, to be safe:",
    escalated: "I've asked for a technician to replace the smoke detector.",
    ticketAcknowledged: "A technician has taken this on and will replace the smoke detector.",
    etaSet: "The technician will be there around {eta}.",
    resolvedCheck: "Is the beeping gone?",
    confirmYes: "Yes, it's quiet",
    confirmNo: "No, it still beeps",
  },
  staffTips: ["A chirp every minute is a dying battery or an old sealed unit: bring a replacement detector, not only a battery."],
};
