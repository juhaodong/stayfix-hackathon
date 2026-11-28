import type { Playbook } from "../types.js";

export const lockedOut: Playbook = {
  id: "locked_out",
  title: "Guest cannot get in",
  problemOf: "stay",
  category: "access",
  group: "access",
  saying: "I cannot get in",
  ends: ["fixed_confirmed", "handed_to_person"],
  signals: ["can't get in", "code doesn't work", "code isn't working", "door code", "locked out", "door won't open", "keybox empty", "standing outside"],
  defaultSeverity: "critical",
  intake: [
    { key: "where", question: "Are you at the building door or the apartment door?", required: true },
    { key: "code_tried", question: "Which code did you type?", required: true },
    { key: "lock_display", question: "Does the lock blink or beep after the code?", required: false },
  ],
  selfServe: {
    appliance: "smart_lock",
    fallbackSteps: [
      "Press the lock's wake button (or touch the keypad) until it lights up.",
      "Type the code slowly, then press the confirm key.",
      "If the lock blinks red 3 times, wait 30 seconds before trying again.",
    ],
    maxRounds: 2,
  },
  escalateWhen: [
    { kind: "self_serve_failed" },
    { kind: "guest_requests_human" },
    { kind: "night", fromHour: 22, toHour: 7 },
  ],
  tickets: [
    {
      id: "let_guest_in",
      team: "property_management",
      title: "Let guest into {unit.code}",
      description: "Guest is outside and cannot get in. Bring a physical key or reset the lock on site.",
      priority: "p1",
      slaMinutes: 30,
      scope: "reservation",
      guestFacing: true,
    },
    {
      id: "inspect_lock",
      team: "property_management",
      title: "Inspect lock at {unit.code}",
      description: "Lock failed for a guest. Check batteries and pairing.",
      priority: "p3",
      slaMinutes: 48 * 60,
      scope: "unit",
    },
  ],
  guestComms: {
    paperStatement: "You could not get into the apartment.",
    acknowledge: "I'm sorry you're stuck outside. Let's get you in.",
    selfServeIntro: "Smart locks sometimes go to sleep. Let's try waking it.",
    escalated: "I've asked the team to send someone with a key. I'll tell you here as soon as someone is on the way.",
    ticketAcknowledged: "A colleague has taken this on. I'll tell you here when they are on the way with a key.",
    etaSet: "They'll be with you around {eta}. I'll stay here with you.",
    resolvedCheck: "Are you inside now?",
    confirmYes: "Yes, I'm in",
    confirmNo: "No, still locked out",
  },
  raiseAtNight: true,
  staffTips: [
    "Never send the code for a different unit. Check the reservation first.",
    "Late night + family with kids → priority goes up; offer a café voucher while waiting.",
  ],
};
