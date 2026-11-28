import type { Playbook } from "../types.js";

/** Behind a smart lock the guest's own code opens the door again: Fixie gives it. A key that is gone needs a person. */
export const lostKey: Playbook = {
  id: "lost_key",
  title: "Key or card lost",
  problemOf: "stay",
  category: "access",
  group: "access",
  saying: "I lost the key",
  ends: ["answered", "fixed_confirmed", "handed_to_person"],
  signals: ["lost key", "lost my key", "key card", "schlüssel", "can't find the key"],
  defaultSeverity: "high",
  intake: [
    { key: "inside", question: "Are you inside the apartment right now?", required: true },
    { key: "where_lost", question: "Any idea where it got lost?", required: false },
  ],
  answers: ["doorCode"],
  selfServe: {
    door: ["smart_lock"],
    fallbackSteps: [
      "Your door works with your personal code, no key needed: type the code from your stay on the keypad by the door and press the check mark.",
      "If the keypad stays dark, press any key once to wake it, then type the code again.",
    ],
    maxRounds: 1,
    summary: "Give the guest their own door code again",
  },
  escalateWhen: [
    { kind: "door_lock", is: ["key_box", "physical_key"] },
    { kind: "self_serve_failed" },
    { kind: "guest_requests_human" },
  ],
  tickets: [
    {
      id: "spare_key",
      team: "property_management",
      title: "Spare key or entry for {unit.code}",
      description: "The guest lost the key, or their code does not open the door. Bring the spare or let them in; note the deposit for a lost key.",
      // Urgent: without a key the guest cannot get in, like a failed lock.
      priority: "p1",
      // Urgent means within half an hour (TicketsService.changePriority's P1).
      slaMinutes: 30,
      scope: "reservation",
      guestFacing: true,
    },
    {
      id: "change_lock_code",
      team: "property_management",
      title: "Reset lock / cut new key for {unit.code}",
      description: "A key is lost. Reset the code or replace the cylinder before the next guest.",
      priority: "p3",
      slaMinutes: 24 * 60,
      dueBeforeNextArrivalMinutes: 120,
      scope: "unit",
      when: { kind: "door_lock", is: ["key_box", "physical_key"] },
      insuranceNotice: { title: "Notice of a lost key", why: "whenever a lost key means the lock has to be changed" },
    },
  ],
  guestComms: {
    paperStatement: "You were without a working key to the apartment.",
    acknowledge: "No problem, that happens. Let's sort it.",
    escalated: "I've asked for someone to bring you a spare key. I'll tell you here as soon as someone is on the way.",
    ticketAcknowledged: "A colleague has taken this on. I'll tell you here when they are on the way with your spare key.",
    etaSet: "They'll be there around {eta}.",
    resolvedCheck: "Are you in?",
  },
  staffTips: [
    "Lost key fee is in the house rules; mention it kindly, after the guest is in.",
    "Smart lock units: Fixie gives the guest their own code again; what reaches you is a code that does not open.",
  ],
};
