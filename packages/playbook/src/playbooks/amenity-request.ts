import type { Playbook } from "../types.js";

const ITEMS = [
  ["tv", "television", "fernseher", "netflix"],
  ["hair dryer", "hairdryer", "föhn", "fön"],
  ["iron", "bügeleisen"],
  ["coffee machine", "kaffeemaschine"],
  ["microwave", "mikrowelle"],
  ["baby cot", "crib", "babybett"],
  ["high chair", "hochstuhl"],
  ["extra towels", "towels", "handtücher"],
  ["extra pillow", "pillow", "kissen"],
  ["fan", "ventilator"],
  ["air conditioning", "ac", "klimaanlage"],
];

/** A request for something the guest would like to have: the listing answers it; only a listed thing that fails is a fault. */
export const amenityRequest: Playbook = {
  id: "amenity_request",
  title: "Something the guest would like to have",
  problemOf: "stay",
  category: "amenities",
  group: "info",
  saying: "Is there a TV?",
  signals: ITEMS.flat().filter((w) => w !== "ac"),
  defaultSeverity: "low",
  intake: [],
  answerOnly: {
    how:
      "Answer from stay.unit.equipment, appliances, houseRules and faqs. Listed and working: say where it is. Not listed but something a colleague can bring (a baby cot, a high chair, extra towels or bedding): call_colleague (needs_answer) so a colleague checks the building's storage, and say a colleague checks and will answer here; promise nothing. Anything else not listed: say kindly the apartment does not have it and we cannot add it, offer what is there instead or a place nearby, and call no colleague.",
    fault: "The listing has it and it is missing, broken or not operational: that is a fault: open a case with the playbook that fits, else other.",
  },
  escalateWhen: [{ kind: "guest_requests_human" }],
  tickets: [
    {
      id: "amenity_question",
      team: "guest_communication",
      title: "Guest asks a person about something at {unit.code}",
      description: "The guest asked for something the listing does not have and wants to talk to a person.",
      priority: "p3",
      slaMinutes: 4 * 60,
      scope: "reservation",
      guestFacing: true,
    },
  ],
  ends: ["answered", "handed_to_person"],
  guestComms: {
    acknowledge: "Let me look at what the apartment has.",
    escalated: "I've asked a colleague to help with this. They will answer you here.",
    ticketAcknowledged: "A colleague is looking at your request.",
    etaSet: "You'll hear from us by {eta}.",
    resolvedCheck: "Is there anything else I can help with?",
  },
  staffTips: ["Fixie answers requests from the listing and declines what it does not have; a baby cot, a high chair or extra linen comes to you to check the building's storage; a listed thing that is missing or broken comes to you as a fault."],
};
