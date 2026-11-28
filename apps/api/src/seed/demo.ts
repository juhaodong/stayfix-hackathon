/**
 * Background work for the demo, created through the domain services so every ticket has a real
 * event timeline. BER-MIT-101 stays clean for the live hot-water demo.
 */
import { seedSuggestions } from "./suggestions.js";
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import type { CaseWorkflowService } from "../domain/case-workflow.service.js";
import type { CasesService } from "../domain/cases.service.js";
import type { ConversationsService } from "../domain/conversations.service.js";
import type { OwnersService } from "../domain/owners.service.js";
import type { TicketsService } from "../domain/tickets.service.js";
import { BuildingSchema, ReservationSchema, StaffLocationSchema, StaffSchema, UnitSchema } from "../entities/index.js";
import { CAST } from "./cast.js";
import { currentSecret, noteGivenToStay } from "../domain/access-codes.js";
import { seedLearning } from "./learning.js";
import { seedApartmentSample } from "./apartment.js";

export interface DemoDeps {
  orm: MikroORM;
  conversations: ConversationsService;
  cases: CasesService;
  tickets: TicketsService;
  workflow: CaseWorkflowService;
  owners: OwnersService;
  /** Wait until reactions triggered so far have run. */
  settle: () => Promise<void>;
}

export async function seedDemo({ orm, conversations, cases, tickets, workflow, owners, settle }: DemoDeps) {
  const concierge: Actor = { type: "agent", agentId: "concierge" };
  const { lena, marta, erik, david } = CAST;
  const inMin = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

  async function inHouse(code: string) {
    const r = await orm.em.fork().findOneOrFail(ReservationSchema, { unit: { code }, status: "in_house" });
    const conv = await conversations.findOrStart({ reservationId: r.id, channel: "app_chat" });
    return { r, conv };
  }

  async function guestCase(code: string, playbookId: string, said: string[], summary: string) {
    const { r, conv } = await inHouse(code);
    for (const text of said) await conversations.post(conv.id, { role: "guest", text, audience: "everyone" }, { type: "guest" });
    const c = await cases.open({ conversationId: conv.id, playbookId, summary }, concierge);
    return { r, conv, c };
  }

  // 1. Dirty on arrival in Kreuzberg: cleaner accepted, on the way.
  {
    const { conv, c } = await guestCase(
      "BER-KRZ-102",
      "unit_not_clean",
      ["We just arrived and the bathroom is dirty, hair in the shower and no towels."],
      "Bathroom not clean, no towels",
    );
    const {
      tickets: [reclean],
      guestMessage,
    } = await workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, concierge);
    // The concierge always answers after escalating, in the playbook's words.
    await conversations.post(conv.id, { role: "agent", text: guestMessage!, audience: "everyone" }, concierge);
    await tickets.assign(reclean!.id, { assignee: marta.name }, marta);
    await tickets.changeStatus(reclean!.id, { to: "acknowledged" }, marta);
    await tickets.setEta(reclean!.id, { eta: inMin(55) }, marta);
  }

  // 2. Locked out in Munich last night: guest is in, the lock still needs a look.
  {
    const { conv, c } = await guestCase(
      "MUC-SCH-102",
      "locked_out",
      ["The door code isn't working!! We're outside with two kids.", "Still red."],
      "Keypad rejects code at apartment door",
    );
    const { tickets: opened, guestMessage } = await workflow.escalate(
      { caseId: c.id, selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false },
      concierge,
    );
    await conversations.post(conv.id, { role: "agent", text: guestMessage!, audience: "everyone" }, concierge);
    const letIn = opened.find((t) => t.playbookStep === "let_guest_in")!;
    // Isar Homes runs the Munich building with its own team.
    await tickets.assign(letIn.id, { assignee: david.name }, david);
    await tickets.changeStatus(letIn.id, { to: "in_progress" }, david);
    await tickets.changeStatus(letIn.id, { to: "done", reason: "Let them in with the spare key, 00:20" }, david);
    await settle();
    await conversations.post(c.conversationId, { role: "guest", text: "Yes we're in, thank you!", audience: "everyone" }, { type: "guest" });
    await workflow.resolve({ caseId: c.id, guestConfirmed: true }, concierge);
  }

  // 3. Wi-Fi down during a work stay in Vienna: the router reset did not help, Anna asked for a
  // person and nobody has answered yet (the colleague on duty was pulled in by the handover).
  {
    const { conv } = await inHouse("VIE-NEU-101");
    const anna = (text: string) => conversations.post(conv.id, { role: "guest", text, audience: "everyone" }, { type: "guest" });
    await anna("The Wi-Fi is down and I have a work call at 9 tomorrow.");
    const c = await cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi down, work call at 9 tomorrow" }, concierge);
    await conversations.post(conv.id, { role: "agent", text: "Sorry, Anna. Could you unplug the router for 10 seconds and plug it back in?", audience: "everyone" }, concierge);
    await anna("Did that twice. Still nothing. Can I talk to a real person please?");
    await workflow.escalate(
      { caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: true, note: "Router restarted twice, still down. Work call at 9 tomorrow." },
      concierge,
    );
    await anna("Still not working, and my call starts at 9.");
  }

  // 4. The lift in Linienstraße is broken: a team case for the whole building. Erik took it; the new
  // door sensor costs more than the owner's limit, so it waits for the owner's OK.
  {
    const em = orm.em.fork();
    const b = await em.findOneOrFail(BuildingSchema, { name: "Linienstraße 112" });
    const units = await em.find(UnitSchema, { building: b.id }, { orderBy: { code: "asc" } });
    const unitIds = units.map((u) => u.id);
    // Not BER-MIT-101: it stays clean for the live demo.
    const kase = await cases.openTeam(
      { playbookId: "lift_out_of_order", summary: "Lift out of order at Linienstraße 112", unitId: units.find((u) => u.code !== "BER-MIT-101")!.id, wholeBuilding: true },
      lena,
    );
    const lift = await tickets.create(
      {
        caseId: kase.id,
        title: "Lift out of order at Linienstraße 112",
        description: "Found on the weekly round: the lift stops between floors and the door does not close.",
        team: "maintenance",
        scope: { kind: "building", buildingId: b.id, unitIds },
        priority: "p2",
        slaMinutes: 8 * 60,
        playbookStep: null,
        guestFacing: false,
      },
      lena,
    );
    await tickets.assign(lift.id, { assignee: erik.name }, erik);
    await tickets.changeStatus(lift.id, { to: "acknowledged" }, erik);
    await tickets.comment(lift.id, { text: "Door sensor is dead. New one is €640 with fitting.", internal: true }, erik);
    await owners.estimate(lift.id, { amountEur: 640, note: "A new door sensor, with fitting" }, erik);
  }

  // 5. Dishwasher leak found at cleaning: a team case nobody has taken yet, due tomorrow at noon.
  {
    const u = await orm.em.fork().findOneOrFail(UnitSchema, { code: "BER-MIT-305" });
    const kase = await cases.openTeam({ playbookId: "other", summary: "Dishwasher leaks", unitId: u.id, wholeBuilding: false }, marta);
    await tickets.create(
      {
        caseId: kase.id,
        title: "Dishwasher leaks at BER-MIT-305",
        description: "Found at cleaning: water under the dishwasher after the cycle, under the sink cabinet too.",
        team: "maintenance",
        scope: { kind: "unit", unitId: u.id },
        priority: "p3",
        slaMinutes: Math.ceil((tomorrowAt(12, "Europe/Berlin").getTime() - Date.now()) / 60_000),
        playbookStep: null,
        guestFacing: false,
      },
      marta,
    );
  }

  // 6. Closed by Fixie alone, and guests only chatting with Fixie (no problem to fix).
  {
    const fixie = async (conversationId: string, text: string) => conversations.post(conversationId, { role: "agent", text, audience: "everyone" }, concierge);
    const { conv, c } = await guestCase("VIE-NEU-203", "other", ["There are no towels in the bathroom."], "No towels");
    await fixie(conv.id, "Sorry about that, Priya. Fresh towels are in the linen cupboard next to the bathroom, on the top shelf.");
    await conversations.post(conv.id, { role: "guest", text: "Found them, thank you!", audience: "everyone" }, { type: "guest" });
    await workflow.resolve({ caseId: c.id, guestConfirmed: true }, concierge);

    // Questions Fixie answers in full, with no promise of an action and no day or date that the stay
    // could contradict: the Wi-Fi from the apartment's own data, a garage nearby.
    const wifiAt = await orm.em.fork().findOneOrFail(UnitSchema, { code: "VIE-NEU-102" });
    const wifiPassword = await currentSecret(orm.em.fork(), wifiAt.id, "wifi");
    for (const [code, asked, answer] of [
      ["VIE-NEU-102", "What's the Wi-Fi password?", `The network is “${wifiAt.wifi.ssid}” and the password is ${wifiPassword}.`],
      ["MUC-SCH-204", "Where can we park the car tonight?", "There is a public garage at Hohenzollernstraße 20, two minutes on foot. It is open all night."],
    ] as const) {
      const { r, conv: chat } = await inHouse(code);
      await conversations.post(chat.id, { role: "guest", text: asked, audience: "everyone" }, { type: "guest" });
      await fixie(chat.id, answer);
      // The password went to this stay: the access log says so, as it does for the stay page.
      if (code === "VIE-NEU-102") {
        const em = orm.em.fork();
        await noteGivenToStay(em, { unitId: wifiAt.id, which: "wifi", reservationId: r.id, reservationCode: r.code, how: "stay" });
        await em.flush();
      }
    }
  }

  // Technicians who share where they are: sharing is off for everyone else until they
  // turn it on. In the demo they are on call around the clock, so the map shows them whenever it is
  // opened. Invented positions in each city; only the latest is kept.
  {
    const em = orm.em.fork();
    const now = new Date();
    const staff = await em.find(StaffSchema, { id: { $in: DEMO_POSITIONS.map(([id]) => id) } });
    // A position for someone who is not a colleague would never show: say so here rather than on an empty map.
    const unknown = DEMO_POSITIONS.filter(([id]) => !staff.some((s) => s.id === id)).map(([id]) => id);
    if (unknown.length) throw new Error(`Demo positions for people in no team: ${unknown.join(", ")}`);
    for (const s of staff) Object.assign(s, { shareLocation: true, hours: AROUND_THE_CLOCK });
    for (const [staffId, lat, lng, minutesAgo] of DEMO_POSITIONS)
      em.create(StaffLocationSchema, { staff: staffId, lat, lng, accuracy: 20, at: new Date(now.getTime() - minutesAgo * 60_000) });
    await em.flush();
  }

  // The apartment page's sample on BER-KRZ-101: a case, its jobs, the owner's decisions.
  await seedApartmentSample({ orm, conversations, cases, tickets, workflow, owners, settle });

  await seedLearning(orm); // closed cases the playbooks learn from
  await seedSuggestions(orm); // the Suggestions page's demo
  await settle();
}

/** The demo technicians' hours: every day, all day (the demo can be shown at any hour). */
const AROUND_THE_CLOCK = { days: [0, 1, 2, 3, 4, 5, 6], from: "00:00", to: "24:00", timeZone: "Europe/Berlin" };

/** Demo technicians' positions: staff id, latitude, longitude, minutes since the phone last said. Invented. */
const DEMO_POSITIONS: [string, number, number, number][] = [
  ["tom", 52.4935, 13.362, 1], // Schöneberg, on the way east
  ["hannes", 52.5276, 13.3938, 2], // at Linienstraße 112
  ["marta", 52.5003, 13.4209, 1], // at Oranienstraße 31
  ["erik", 52.509, 13.448, 12], // Friedrichshain, last seen 12 min ago
  ["david", 48.1555, 11.585, 3], // Munich, Schwabing
];

/** Tomorrow at this hour in the zone (the due time the console shows as "tomorrow at 12:00"). */
function tomorrowAt(hour: number, timeZone: string): Date {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(Date.now() + 86_400_000));
  const guess = new Date(`${day}T${String(hour).padStart(2, "0")}:00:00Z`);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(guess).map((p) => [p.type, p.value]));
  const wall = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!);
  return new Date(guess.getTime() - (wall - guess.getTime()));
}
