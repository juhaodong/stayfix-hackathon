import type { Playbook } from "../types.js";

/** Not a fault, but a request that touches two stays: the guest leaving and the guest arriving. */
export const earlyCheckin: Playbook = {
  id: "early_checkin",
  title: "Early check-in or late check-out",
  problemOf: "stay",
  category: "checkin",
  group: "stay",
  saying: "Can I check in earlier?",
  ends: ["answered", "handed_to_person"],
  signals: ["early check-in", "check in early", "late check-out", "check out later", "arrive earlier", "leave later"],
  defaultSeverity: "low",
  intake: [
    { key: "time", question: "What time would you like?", required: true },
    { key: "luggage_only", question: "Would dropping your bags early be enough?", required: false },
  ],
  escalateWhen: [{ kind: "always" }],
  tickets: [
    {
      id: "check_turnover",
      team: "guest_communication",
      title: "Early check-in / late check-out request at {unit.code}",
      description: "Check the previous and next stay and the cleaning slot; confirm or offer luggage drop.",
      priority: "p3",
      slaMinutes: 2 * 60,
      scope: "reservation",
      guestFacing: true,
    },
    {
      id: "move_cleaning",
      team: "cleaning",
      title: "Move cleaning at {unit.code} earlier",
      description: "The next guest arrives soon and asked to come early; clean first in the round.",
      priority: "p2",
      slaMinutes: 4 * 60,
      scope: "unit",
      when: { kind: "next_checkin_within", hours: 24 },
    },
  ],
  guestComms: {
    paperStatement: "You could not check in as early as you asked.",
    acknowledge: "Let me check what's possible.",
    escalated: "I've asked a colleague to check the cleaning schedule. I'll write here as soon as I know.",
    ticketAcknowledged: "A colleague has taken this on. I'll write here as soon as I know.",
    etaSet: "I'll confirm by {eta}.",
    resolvedCheck: "Does that work for you?",
  },
  staffTips: [
    "Same-day turnover → only possible if the cleaner can go there first; never promise before cleaning confirms.",
    "Late check-out is easy when nobody arrives that day: confirm right away.",
  ],
};
