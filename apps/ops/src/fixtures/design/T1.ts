import type { FlowStats, Playbook } from "@stayfix/playbook";
import { codePlaybook } from "@stayfix/playbook";

import type { DesignFixture } from "@/lib/fixture-api";

/**
 * Design fixture `design-T1`: Wi-Fi not working as the
 * design draws it, in a person's draft: the job "Swap the router" changed from "as soon as possible" to
 * booking a visit, and its "Book a visit" step. The guest's offer line still names a team, as the design
 * shows it: the check catches it as it is typed.
 */
const base = codePlaybook("wifi_down")!;

/** Wi-Fi not working as published: the router swap goes "as soon as possible". */
export const wifiBefore: Playbook = {
  ...base,
  intake: [
    { key: "since_when", question: "Since when is the Wi-Fi down?", required: true, short: "Since when?" },
    { key: "router_lights", question: "Do the router's lights blink?", required: false, short: "Do the router's lights blink?" },
  ],
  selfServe: { ...base.selfServe!, summary: "Unplug the router, wait 30 seconds, plug it in" },
  escalateWhen: [{ kind: "self_serve_failed" }, { kind: "guest_requests_human" }],
  labels: {
    "start.lines": "",
    "self_serve.label": "The guest tries · 3 steps",
    "self_serve.person": "",
    "check_connection.lines": "*Guest support* · within *30 min* · offers a hotspot",
    "swap_router.label": "Job",
    "swap_router.lines": "*Maintenance* · visit: *as soon as possible*",
  },
  tickets: [
    { id: "check_connection", name: "Check the connection", team: "guest_communication", title: "Wi-Fi down at {unit.code}", description: "Check the provider and offer a hotspot.", priority: "p2", slaMinutes: 30, scope: "reservation", guestFacing: true },
    { id: "swap_router", name: "Swap the router", team: "property_management", title: "Swap the router at {unit.code}", description: "Swap the router.", priority: "p3", slaMinutes: 24 * 60, scope: "unit" },
  ],
  ends: ["fixed_confirmed", "visit_done"],
  endsAt: [{ kind: "fixed_confirmed", from: "self_serve" }],
};

/** The draft: the router swap books a visit. */
export const wifiDraft: Playbook = {
  ...wifiBefore,
  // The draft's own line for the swap is the flow's: "visit: book a visit".
  labels: Object.fromEntries(Object.entries(wifiBefore.labels ?? {}).filter(([k]) => k !== "swap_router.lines")),
  tickets: [
    wifiBefore.tickets[0]!,
    {
      ...wifiBefore.tickets[1]!,
      visit: {
        who: "assignee_else_team",
        minutes: 45,
        windowMinutes: 60,
        leadMinutes: 120,
        hours: { days: [1, 2, 3, 4, 5, 6], from: "08:00", to: "18:00" },
        within: "stay",
        offer: 3,
        entry: "ask",
        remindMinutesBefore: 60,
        guestLines: { offer: "A Maintenance technician can come to swap the router. Which time suits you?", booked: "Booked: {slot}. {firstName}, a technician, will come." },
      },
    },
  ],
  ends: ["fixed_confirmed", "visit_done", "handed_to_person"],
  endsAt: [
    { kind: "fixed_confirmed", from: "self_serve" },
    { kind: "visit_done", from: "swap_router:visit" },
    { kind: "handed_to_person", from: "swap_router:visit", label: "No time fits → a person" },
  ],
};

/** How it went in the last 30 days: the steps worked 22 times of 30. */
export const wifiStats: FlowStats = { total: 30, worked: 22, stillNotWorking: 8, askedForPerson: 0, ends: { "fixed_confirmed@self_serve": 22 } };

export const design: DesignFixture = { clock: "2026-11-27T19:55:00+01:00", persona: "jonas", routes: [] };
