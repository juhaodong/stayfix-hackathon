import type { Playbook } from "../types.js";

export const wifiDown: Playbook = {
  id: "wifi_down",
  title: "Wi-Fi not working",
  problemOf: "apartment",
  category: "amenities",
  group: "repair",
  saying: "The Wi-Fi is not working",
  ends: ["fixed_confirmed", "visit_done"],
  signals: ["wifi", "wi-fi", "internet", "no connection", "router", "can't connect", "kein internet"],
  defaultSeverity: "medium",
  intake: [
    { key: "devices", question: "Is it down on all your devices, or just one?", required: true },
    { key: "router_lights", question: "What do the lights on the router show (green, red, blinking)?", required: false },
    { key: "urgent", question: "Do you need it for something soon, like a call?", required: false },
  ],
  selfServe: {
    appliance: "router",
    fallbackSteps: [
      "Find the router (usually in the hallway or living room).",
      "Unplug it for 10 seconds, then plug it back in.",
      "Wait 3 minutes until the lights are steady, then reconnect.",
    ],
    maxRounds: 1,
  },
  escalateWhen: [
    { kind: "self_serve_failed" },
    { kind: "guest_requests_human" },
    { kind: "guest_says", anyOf: ["call", "meeting", "work", "presentation"] },
  ],
  tickets: [
    {
      id: "check_internet",
      team: "guest_communication",
      title: "Wi-Fi down at {unit.code}",
      description: "Router restart didn't help. Check the provider status page and send the guest a hotspot option.",
      priority: "p2",
      slaMinutes: 30,
      scope: "reservation",
      guestFacing: true,
    },
    {
      id: "replace_router",
      team: "property_management",
      title: "Check router at {unit.code}",
      description: "Wi-Fi failed for a guest and a restart didn't fix it. Check or swap the router.",
      priority: "p3",
      slaMinutes: 24 * 60,
      scope: "unit",
      when: { kind: "repeat_issue", withinDays: 30 },
    },
  ],
  guestComms: {
    paperStatement: "The Wi-Fi in the apartment did not work.",
    acknowledge: "Sorry about the Wi-Fi. Let's get you back online.",
    selfServeIntro: "A quick router restart fixes this most of the time.",
    escalated: "Thanks for trying. I've asked a colleague to check the connection. I'll tell you here as soon as someone has it.",
    ticketAcknowledged: "A colleague is on it.",
    etaSet: "We expect it back by {eta}.",
    resolvedCheck: "Is the Wi-Fi working again?",
  },
  staffTips: [
    "Business guest with a call → offer a mobile hotspot code or a nearby café with good Wi-Fi right away.",
    "Check the provider's outage page before sending anyone.",
  ],
};
