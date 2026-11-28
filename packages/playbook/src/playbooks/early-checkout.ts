import type { Playbook } from "../types.js";

/** Leaving earlier than booked: the guest's own choice, settled by Fixie; only money back needs a person. */
export const earlyCheckout: Playbook = {
  id: "early_checkout",
  title: "Early check-out",
  problemOf: "stay",
  category: "checkin",
  group: "stay",
  saying: "Can I check out earlier?",
  signals: ["check out earlier", "check-out earlier", "checkout earlier", "early check-out", "early checkout", "leave earlier", "leave early", "leave a day early", "früher auschecken", "früher abreisen"],
  defaultSeverity: "low",
  intake: [{ key: "when", question: "When would you like to leave?", required: true, short: "When?" }],
  escalateWhen: [{ kind: "guest_requests_human" }],
  settle: {
    changes: ["early_check_out"],
    toPerson: [{ kind: "money", when: "The guest asks for money back for the nights they no longer stay." }],
    guestLines: {
      confirmed: "Done: your check-out is now {date} at {time}.",
      notPossible: "I can't move your check-out to that time: {reason}",
      confirm: "Just to be sure: you'd like to check out on {date} at {time}? Your stay then ends at that time.",
      leaving: {
        smart_lock: "When you leave, pull the door shut behind you: it locks by itself. Your code keeps working until {codeUntil}.",
        key_box: "When you leave, lock the door and put the keys back in the key box, then close it.",
        physical_key: "When you leave, lock the door and leave the keys where your check-in instructions say.",
      },
    },
  },
  stayChange: "dates",
  tickets: [
    {
      id: "early_departure",
      team: "guest_communication",
      title: "Early check-out question at {unit.code}",
      description: "The guest leaves earlier and wants to talk to a person; check what they need.",
      priority: "p3",
      slaMinutes: 4 * 60,
      scope: "reservation",
      guestFacing: true,
    },
  ],
  ends: ["answered", "handed_to_person"],
  guestComms: {
    paperStatement: "You checked out earlier than booked.",
    acknowledge: "Of course, let me change that for you.",
    escalated: "I've asked a colleague to help with this. They will answer you here.",
    ticketAcknowledged: "A colleague has taken this on.",
    etaSet: "You'll hear from us by {eta}.",
    resolvedCheck: "Is there anything else I can help with?",
  },
  staffTips: [
    "An earlier check-out needs nobody's OK: Fixie records it and moves the departure cleaning.",
    "Money back for nights not stayed is a refund: the usual refund limits apply.",
  ],
};
