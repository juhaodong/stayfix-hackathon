import type { Playbook } from "../types.js";

/**
 * A request that touches two stays, the guest leaving and the guest arriving: settled by Fixie when the
 * cleaning plan and the stays before and after leave room, else the luggage or a colleague.
 */
export const earlyCheckin: Playbook = {
  id: "early_checkin",
  title: "Early check-in or late check-out",
  problemOf: "stay",
  category: "checkin",
  group: "stay",
  saying: "Can I check in earlier?",
  ends: ["answered", "handed_to_person"],
  signals: ["early check-in", "check in early", "late check-out", "late checkout", "check out later", "arrive earlier", "leave later", "später auschecken", "früher einchecken"],
  defaultSeverity: "low",
  intake: [
    { key: "time", question: "What time would you like?", required: true },
    { key: "luggage_only", question: "Would dropping your bags early be enough?", required: false },
  ],
  escalateWhen: [{ kind: "guest_requests_human" }],
  settle: {
    changes: ["late_check_out", "early_check_in"],
    toPerson: [
      { kind: "needs_answer", when: "The time the guest needs is outside what the plan allows and leaving the luggage does not help them." },
      { kind: "money", when: "The guest offers to pay for more time, or asks for money back." },
    ],
    guestLines: {
      confirmed: "Done: your {what} is now {date} at {time}. There is no charge for this.",
      notPossible: "I can't move it to that time: {reason}",
      leaving: {
        smart_lock: "When you leave, pull the door shut behind you: it locks by itself. Your code works until {time}.",
        key_box: "When you leave, lock the door and put the keys back in the key box, then close it.",
        physical_key: "When you leave, lock the door and leave the keys where your check-in instructions say.",
      },
    },
  },
  tickets: [
    {
      id: "check_turnover",
      team: "guest_communication",
      title: "Early check-in / late check-out request at {unit.code}",
      description: "The guest needs a time outside what the plan allows; see whether the cleaning can move or offer luggage drop.",
      priority: "p3",
      slaMinutes: 2 * 60,
      scope: "reservation",
      guestFacing: true,
    },
  ],
  guestComms: {
    paperStatement: "You could not check in as early as you asked.",
    acknowledge: "Let me check what's possible.",
    escalated: "I've asked a colleague to look at the cleaning schedule. They will answer you here.",
    ticketAcknowledged: "A colleague has taken this on. I'll write here as soon as I know.",
    etaSet: "I'll confirm by {eta}.",
    resolvedCheck: "Does that work for you?",
  },
  staffTips: [
    "Same-day turnover → only possible if the cleaner can go there first; never promise before cleaning confirms.",
    "Fixie confirms by itself what the plan allows (latest check-out 14:00, earliest check-in 12:00, around the cleaning); what reaches you is outside it.",
  ],
};
