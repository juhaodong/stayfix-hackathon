/**
 * Fixie decides a later check-out from the calendar on its own: granted when it fits (the cleaning
 * moves after it and still ends by the next check-in), politely declined when it does not, with no
 * other time and no colleague. The real Mastra loop on a scripted model.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { readUIMessageStream, type UIMessageChunk } from "ai";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { ChatService } from "../src/chat/chat.service.js";
import { StayTimesService } from "../src/domain/stay-times.service.js";
import { EventSchema, PropertySchema, ReservationSchema, TicketSchema } from "../src/entities/index.js";
import { createTeam, createTestOrm, resetDb, services, testReservation, tomorrowAt } from "./db.js";
import { scriptedModel } from "./mock-model.js";

const TZ = "Europe/Berlin";
const concierge: Actor = { type: "agent", agentId: "concierge" };
const localDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);
const DEPARTURE = () => localDate(tomorrowAt(10));

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
beforeEach(async () => {
  await resetDb(orm);
  const em = orm.em.fork();
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
  const r = await em.findOneOrFail(ReservationSchema, "r1");
  r.checkOutAt = tomorrowAt(10);
  r.departureDate = DEPARTURE();
  r.checkOutTime = "10:00";
  await em.flush();
});

/** The next guest arriving in the same apartment on the departure day, at `checkIn`. */
async function nextArrival(checkIn: string) {
  const em = orm.em.fork();
  const at = tomorrowAt(Number(checkIn.slice(0, 2)));
  em.create(ReservationSchema, { ...testReservation({ id: "r-next", unit: "u1", guest: "Mia Next", checkInAt: at, checkOutAt: new Date(at.getTime() + 3 * 86_400_000), state: "pre_checkin" }), arrivalDate: DEPARTURE(), checkInTime: checkIn } as never);
  await em.flush();
}

/** The departure cleaning, planned for the departure day at `time`. */
async function cleaning(time: string, status: "todo" | "in_progress" = "todo") {
  const s = services(orm);
  const job = await s.tickets.create({ caseId: null, title: "Departure clean", description: "", team: "guest_communication", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, concierge);
  const em = orm.em.fork();
  const t = await em.findOneOrFail(TicketSchema, job.id);
  t.department = "housekeeping";
  t.scheduledDate = DEPARTURE();
  t.scheduledTime = time;
  t.status = status;
  await em.flush();
  return job.id;
}

async function drain(stream: ReadableStream<UIMessageChunk>) {
  let text = "";
  for await (const m of readUIMessageStream({ stream })) text = m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ");
  return text;
}

type ToolResult = { role: string; content: { type: string; output?: { value?: Record<string, unknown> } }[] };
/** The latest stay-times result the model was shown. */
const lastResult = (prompt: unknown): Record<string, unknown> =>
  (prompt as ToolResult[]).filter((m) => m.role === "tool").flatMap((m) => m.content.map((c) => c.output?.value ?? {})).at(-1) ?? {};
/** A model that says what the tool gave it to say. */
const saidByTool = (prompt: unknown): string => String(lastResult(prompt).guestMessage ?? "");

function withModel(steps: Parameters<typeof scriptedModel>[0]) {
  const s = services(orm);
  const { model, prompts } = scriptedModel(steps);
  const stayTimes = new StayTimesService(orm.em, s.bus, s.cases, s.tickets, s.conversations);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, model, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, s.conversations, stayTimes);
  return { s, prompts, chat: new ChatService(agents, s.conversations) };
}

const ask = (time: string) => [
  { tools: [{ name: "stay_times", input: {} }] },
  { tools: [{ name: "change_stay_times", input: { change: "late_check_out", time } }] },
  { text: saidByTool },
];

const reservation = () => orm.em.fork().findOneOrFail(ReservationSchema, "r1");
const job = (id: string) => orm.em.fork().findOneOrFail(TicketSchema, id);
const colleagueJobs = async () => (await orm.em.fork().find(TicketSchema, { department: { $ne: "housekeeping" } })).length;

describe("a later check-out, decided by Fixie", () => {
  it("nobody arrives that day: granted at once, the cleaning moves after it, the case is settled", async () => {
    const clean = await cleaning("11:00");
    const { s, chat } = withModel(ask("13:00"));
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const text = await drain(chat.turn(conv.id, "Could we stay until 13:00 tomorrow? Our train is at 14:30."));

    expect(text).toContain("Done: your check-out is now");
    expect(text).toContain("at 13:00");
    expect((await reservation()).checkOutTime).toBe("13:00");
    // The cleaning keeps its hour after the check-out.
    expect(await job(clean)).toMatchObject({ scheduledDate: DEPARTURE(), scheduledTime: "14:00" });
    const moved = await orm.em.fork().find(EventSchema, { type: "reservation.times_changed" });
    expect(moved.map((e) => e.payload)).toMatchObject([{ change: "late_check_out", from: { time: "10:00" }, to: { date: DEPARTURE(), time: "13:00" } }]);
    const c = (await s.cases.list({})).find((x) => x.conversationId === conv.id)!;
    expect(c).toMatchObject({ playbookId: "early_checkin", status: "resolved" });
    expect(await colleagueJobs()).toBe(0);
  });

  it("the next guests arrive at 15:00: 13:00 is declined in guest words with help for the luggage, no other time, no colleague; 12:30 is granted and the cleaning still ends by 15:00", async () => {
    await nextArrival("15:00");
    const clean = await cleaning("11:00");
    const { s, chat, prompts } = withModel([...ask("13:00"), ...ask("12:30")]);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });

    const no = await drain(chat.turn(conv.id, "Können wir bis 13 Uhr bleiben?"));
    expect(no).toBe("I can't move it to that time: the next guests arrive that day, and the apartment has to be cleaned for them first. If it helps, I can find a place nearby to leave your luggage until you go.");
    expect(lastResult(prompts[2])).toEqual({ changed: false, reason: "the next guests arrive that day, and the apartment has to be cleaned for them first.", guestMessage: no });
    expect((await reservation()).checkOutTime).toBe("10:00");
    expect(await job(clean)).toMatchObject({ scheduledTime: "11:00" });
    expect(await s.cases.openCaseOf(conv.id)).toBeNull();
    expect(await colleagueJobs()).toBe(0);

    const yes = await drain(chat.turn(conv.id, "Und bis 12:30?"));
    expect(yes).toContain("at 12:30");
    expect((await reservation()).checkOutTime).toBe("12:30");
    expect(await job(clean)).toMatchObject({ scheduledTime: "12:30" });
    expect(await colleagueJobs()).toBe(0);
  });

  it("pest control open on the apartment: a later check-out is declined, the cleaning keeps its time", async () => {
    const clean = await cleaning("11:00");
    const s = services(orm);
    await s.tickets.create({ caseId: null, title: "Pest control", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p1", slaMinutes: null, playbookStep: "pest_control", guestFacing: false }, concierge);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const stayTimes = new StayTimesService(orm.em, s.bus, s.cases, s.tickets, s.conversations);
    expect((await stayTimes.now(conv.id)).latestCheckOut).toBe("10:00");
    expect(await stayTimes.change(conv.id, { change: "late_check_out", time: "13:00" }, concierge)).toMatchObject({
      changed: false,
      guestMessage: "I can't move it to that time: the apartment has to be treated before anyone can stay on. If it helps, I can find a place nearby to leave your luggage until you go.",
    });
    expect((await reservation()).checkOutTime).toBe("10:00");
    expect(await job(clean)).toMatchObject({ scheduledTime: "11:00" });
    expect(await colleagueJobs()).toBe(1);
  });

  it("more nights: the stay says how many nights are free after it, never a date", async () => {
    await nextArrival("15:00");
    const s = services(orm);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const stayTimes = new StayTimesService(orm.em, s.bus, s.cases, s.tickets, s.conversations);
    const now = await stayTimes.now(conv.id);
    expect(now.canStayNights).toBe(0);
    expect(JSON.stringify(now)).not.toContain("r-next");
    await orm.em.fork().nativeDelete(ReservationSchema, { id: "r-next" });
    expect((await stayTimes.now(conv.id)).canStayNights).toBeNull();
  });

  it("the apartment's own latest check-out, inherited from its property, limits it", async () => {
    const em = orm.em.fork();
    const p = await em.findOneOrFail(PropertySchema, "prp-000000000001");
    p.houseRules = { checkOutTime: null, latestCheckOutTime: "12:00", checkOutInstructions: [], fireSafetyInstructions: [], firstAidInstructions: [] };
    await em.flush();
    const { s, chat } = withModel(ask("13:00"));
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const text = await drain(chat.turn(conv.id, "Can we stay until 1 pm?"));
    expect(text).toBe("I can't move it to that time: this apartment does not allow a check-out that late. If it helps, I can find a place nearby to leave your luggage until you go.");
    expect((await reservation()).checkOutTime).toBe("10:00");
  });

  it("no time to clean before the next check-in, or a cleaning already under way: declined with help for the luggage, never handed over", async () => {
    await nextArrival("11:00");
    const s = services(orm);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const stayTimes = new StayTimesService(orm.em, s.bus, s.cases, s.tickets, s.conversations);
    expect((await stayTimes.now(conv.id)).latestCheckOut).toBe("10:00");
    expect(await stayTimes.change(conv.id, { change: "late_check_out", time: "12:00" }, concierge)).toMatchObject({ changed: false, guestMessage: "I can't move it to that time: the next guests arrive that day, and the apartment has to be cleaned for them first. If it helps, I can find a place nearby to leave your luggage until you go." });

    await orm.em.fork().nativeDelete(ReservationSchema, { id: "r-next" });
    await cleaning("09:00", "in_progress");
    expect(await stayTimes.change(conv.id, { change: "late_check_out", time: "12:00" }, concierge)).toMatchObject({ changed: false, guestMessage: "I can't move it to that time: the apartment's cleaning has already started. If it helps, I can find a place nearby to leave your luggage until you go." });
    expect((await reservation()).checkOutTime).toBe("10:00");
    expect(await colleagueJobs()).toBe(0);
  });
});
