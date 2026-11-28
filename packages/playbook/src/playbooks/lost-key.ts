import type { Playbook } from "../types.js";

export const lostKey: Playbook = {
  id: "lost_key",
  title: "Key or card lost",
  problemOf: "stay",
  category: "access",
  group: "access",
  saying: "I lost the key",
  ends: ["fixed_confirmed", "handed_to_person"],
  signals: ["lost key", "lost my key", "key card", "schlüssel", "can't find the key"],
  defaultSeverity: "high",
  intake: [
    { key: "inside", question: "Are you inside the apartment right now?", required: true },
    { key: "where_lost", question: "Any idea where it got lost?", required: false },
  ],
  escalateWhen: [{ kind: "always" }],
  tickets: [
    {
      id: "spare_key",
      team: "property_management",
      title: "Bring spare key to {unit.code}",
      description: "Guest lost the key. Bring the spare and note the deposit.",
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
      when: { kind: "next_checkin_within", hours: 72 },
      insuranceNotice: { title: "Notice of a lost key", why: "whenever a lost key means the lock has to be changed" },
    },
  ],
  guestComms: {
    paperStatement: "You were without a working key to the apartment.",
    acknowledge: "No problem, that happens. Let's sort it.",
    escalated: "I've asked for someone to bring you a spare key. I'll tell you here as soon as someone is on the way.",
    ticketAcknowledged: "A colleague has taken this on. I'll tell you here when they are on the way with your spare key.",
    etaSet: "They'll be there around {eta}.",
    resolvedCheck: "Did you get the spare key?",
  },
  staffTips: ["Lost key fee is in the house rules; mention it kindly, after the guest is in.", "Smart lock units: reset the code instead of sending someone."],
};
