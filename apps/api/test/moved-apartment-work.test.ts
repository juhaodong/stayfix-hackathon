/**
 * An apartment's open work after the guest was moved, Fixie's team note and the clock, and the blocked
 * step's reason (the board and the Fix tab give one "since").
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { nowText } from "../src/agents/local-times.js";
import { ChatService } from "../src/chat/chat.service.js";
import { withoutClockAsides } from "../src/dispatcher/reason.js";
import { ReservationSchema, TeamSchema, UnitSchema } from "../src/entities/index.js";
import { ApartmentsService, openWorkWord } from "../src/read/apartments.service.js";
import { notDoneBy } from "../src/read/facts/work.js";
import { clockTime } from "../src/domain/time.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTeam, createTestOrm, resetDb, services, equipmentOf, legacyReservation } from "./db.js";
import { scriptedModel } from "./mock-model.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const viewer = { staffId: "lena", name: "Lena Meyer" };
const HOUR = 3_600_000;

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
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", people: [{ id: "tom", name: "Tom Weber" }] });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_l", kind: "property_management", name: "Local Ops Berlin", city: "Berlin", people: [] });
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Junkers Cerapur", selfHelpSteps: ["Press reset."] }]);
  // The demo's story: Anna leaves tomorrow morning, the next guests arrive tomorrow afternoon.
  const r1 = await em.findOneOrFail(ReservationSchema, "r1");
  r1.checkOutAt = new Date(Date.now() + 20 * HOUR);
  em.create(ReservationSchema, legacyReservation({
    id: "r2",
    code: "R-2",
    unit: "u1",
    guest: { name: "Next Guest", email: "next@example.com", language: "en" },
    checkIn: new Date(Date.now() + 26 * HOUR),
    checkOut: new Date(Date.now() + 74 * HOUR),
    guests: 2,
    channel: "direct",
    status: "upcoming",
    purpose: "leisure",
  }));
  await em.flush();
});

const pause = () => new Promise((r) => setTimeout(r, 20));

/** No hot water at Unit u1, escalated, with the api's listeners (the check before the next arrival opens). */
async function hotWater() {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const cb = new CaseViewService(orm.em, noDocuments);
  const apartments = new ApartmentsService(orm.em, new JobViewService(orm.em, s.conversations), cb);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "There is no hot water in the shower.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  await settle();
  const tickets = await s.tickets.list({ caseId: c.id });
  const fix = tickets.find((t) => t.playbookStep === "fix_boiler")!;
  const row = async (code: string) => (await apartments.list()).find((a) => a.code === code)!;
  return { s, c, conv, fix, cb, apartments, settle, row, tickets };
}

describe("an apartment says what is open there until the work is done", () => {
  it("before the move, after the move and after the jobs are done", async () => {
    const { s, c, fix, apartments, settle, row } = await hotWater();
    const check = (await s.tickets.list({ caseId: c.id })).find((t) => t.id !== fix.id && t.team !== "guest_communication" && t.status !== "done");
    expect(check, "the check before the next arrival").toBeTruthy();

    // Before the move: the case says it, as today.
    const before = await row("U1");
    expect(before.openCase?.title).toBe("No hot water");
    expect(before.openWork ?? null).toBeNull();
    expect((await row("U2")).openWork ?? null).toBeNull();

    // The technician accepts and blocks it with a cost above the owner's limit; the guest is moved.
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Heat exchanger is cracked" }, tom);
    await s.owners.estimate(fix.id, { amountEur: 980, note: "Heat exchanger is cracked" }, tom);
    await settle();
    // Fixie answered the guest's report (an unanswered question survives a move).
    await s.conversations.post(c.conversationId, { role: "agent", text: "I've asked for a technician.", audience: "everyone" }, { type: "agent", agentId: "concierge" });
    await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
    await settle();

    const after = await row("U1");
    expect(after.openCase).toBeNull();
    expect(after.tonight).toBeNull();
    expect(after.openWork).toMatchObject({ kind: "repair", title: "No hot water", word: "No hot water, blocked", jobs: 2, blocked: true, attention: "blocked", caseId: c.id });
    // On the apartment the move names who moved: the apartment did not move.
    expect(after.openWork!.line).toMatch(/^Anna moved to U2 at \d\d:\d\d\. Still open: /);
    expect(after.nextArrival).toMatchObject({ reservationCode: "R-2", beforeWorkDone: true });
    // The apartment's own page agrees with the list.
    const page = await apartments.detail("U1");
    expect(page.openWork).toEqual(after.openWork);
    expect(page.nextArrival).toEqual(after.nextArrival);
    // Where the guest went has no problem.
    const moved = await row("U2");
    expect(moved.tonight?.guestName).toBe("Anna Test");
    expect(moved.openCase).toBeNull();
    expect(moved.openWork ?? null).toBeNull();
    expect(JSON.stringify(moved)).not.toMatch(/hot water/i);

    // The owner approves, the repair is done: only the check is left, said as follow-up work, quiet.
    await s.owners.decide(fix.id, "o1", { approved: true }, { type: "owner", ownerId: "o1", name: "Helga Test" });
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await settle();
    const repaired = await row("U1");
    expect(repaired.openWork).toMatchObject({ kind: "follow_up", title: "Follow-up work", word: "Follow-up work", jobs: 1, blocked: false, attention: null, caseId: c.id });
    // The check is due before the next guests come: nothing says it will not be done.
    expect(repaired.nextArrival?.beforeWorkDone).toBeUndefined();
    expect((await apartments.detail("U1")).openWork).toEqual(repaired.openWork);

    // The check is cancelled (not done): nothing open, nothing said.
    await s.tickets.changeStatus(check!.id, { to: "cancelled" }, lena);
    await settle();
    const clean = await row("U1");
    expect(clean.openCase).toBeNull();
    expect(clean.openWork ?? null).toBeNull();
    expect(clean.nextArrival?.beforeWorkDone).toBeUndefined();
    expect((await apartments.detail("U1")).openWork ?? null).toBeNull();
  });
});

describe("the row's word and the arrival sentence are true", () => {
  const now = new Date("2026-11-27T00:00:00Z");
  const next = { id: "r_next", checkIn: new Date("2026-11-28T15:00:00Z") };
  const unit = { kind: "unit" as const, unitId: "u1" };
  const job = (x: Partial<Parameters<typeof notDoneBy>[0]>) => ({ status: "todo" as const, dueAt: null, eta: null, slaBreachedAt: null, scope: unit, ...x }) as Parameters<typeof notDoneBy>[0];
  it("says 'before the work here is done' only when it will not be", () => {
    expect(notDoneBy(job({ status: "blocked" }), next, now)).toBe(true); // the blocked repair
    expect(notDoneBy(job({ dueAt: new Date("2026-11-28T13:00:00Z") }), next, now)).toBe(false); // the check due before the check-in
    expect(notDoneBy(job({ dueAt: new Date("2026-11-28T18:00:00Z") }), next, now)).toBe(true); // due after the check-in
    expect(notDoneBy(job({ dueAt: new Date("2026-11-26T23:00:00Z") }), next, now)).toBe(true); // already late
    expect(notDoneBy(job({ eta: new Date("2026-11-28T16:00:00Z") }), next, now)).toBe(true); // expected after the check-in
    expect(notDoneBy(job({ eta: new Date("2026-11-27T10:00:00Z"), dueAt: new Date("2026-11-27T12:00:00Z") }), next, now)).toBe(false); // the dishwasher, tomorrow noon
    expect(notDoneBy(job({}), next, now)).toBe(false); // no time at all is no reason
    expect(notDoneBy(job({ status: "blocked", scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] } }), next, now)).toBe(false); // the lift
    expect(notDoneBy(job({ status: "blocked", scope: { kind: "reservation", reservationId: "r_in_house", unitId: "u1" } }), next, now)).toBe(false); // the stay in house
  });
  it("names one case's own job, never counts another closed case's jobs into it", () => {
    const at = (m: number) => new Date(Date.UTC(2026, 10, 26, 20, m));
    const card = (id: string, title: string, mainId: string, need: unknown = null) => [id, { card: { title, line: `${title} line.` }, main: { id: mainId }, need }] as const;
    const cards = new Map([card("c_old", "Guest cannot get in", "t_lock"), card("c_new", "No hot water", "t_fix", { reason: "blocked", since: at(0) })]) as never;
    const work = [
      { id: "t_check_lock", title: "Check the lock", status: "todo" as const, assignee: null, createdAt: at(1), case: { id: "c_old" } },
      { id: "t_fix", title: "No hot water at Unit u1", status: "blocked" as const, assignee: "Tom", createdAt: at(2), case: { id: "c_new" } },
      { id: "t_check", title: "Check hot water", status: "todo" as const, assignee: null, createdAt: at(3), case: { id: "c_new" } },
    ];
    expect(openWorkWord(work as never, cards)).toMatchObject({ kind: "repair", word: "No hot water, blocked", jobs: 2, attention: "blocked", caseId: "c_new", line: "No hot water line." });
    // Only follow-ups left, of two cases: one quiet word.
    expect(openWorkWord([work[0]!, work[2]!] as never, cards)).toMatchObject({ kind: "follow_up", word: "Follow-up work", attention: null, blocked: false });
    expect(openWorkWord([], cards)).toBeNull();
  });
});

describe("the blocked step says why, and the board and the Fix tab say the same since", () => {
  it("keeps the technician's reason and the first block's time when a second estimate comes", async () => {
    const { s, c, fix, cb, settle } = await hotWater();
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Heat exchanger is cracked" }, tom);
    await s.owners.estimate(fix.id, { amountEur: 980, note: "Heat exchanger is cracked" }, tom);
    await settle();
    const first = (await cb.detail(c.id, viewer)).fix.steps.find((x) => x.label === "Blocked")!;
    await pause();
    // A colleague sends a new estimate with its own note: the owner is asked again, the block goes on.
    await s.owners.estimate(fix.id, { amountEur: 900, note: "Second quote from Heizung Schmidt: new heat exchanger, fitted." }, lena);
    await settle();

    const detail = await cb.detail(c.id, viewer);
    const step = detail.fix.steps.find((x) => x.label === "Blocked")!;
    expect(step.detail).toBe("Heat exchanger is cracked.");
    expect(step.at).toBe(first.at);
    // The estimate's note is said with the estimate.
    const callout = detail.fix.callouts.find((x) => x.kind === "owner_approval");
    expect(callout?.kind === "owner_approval" && callout.approval.reason).toBe("Second quote from Heizung Schmidt: new heat exchanger, fitted.");
    // The board's card: since the same moment.
    // It waits for the owner: under "Waiting for someone else".
    const b = await cb.board({ scope: "all" }, viewer);
    const card = [...b.needsYou, ...(b.waitingForOthers ?? [])].find((x) => x.caseId === c.id)!;
    expect(card.needsYou?.reason).toBe("blocked");
    expect(card.needsYou?.since).toBe(step.at);
  });
});

describe("nobody's team note states the clock", () => {
  // 01:02 in Berlin.
  const clock = { now: new Date("2026-11-27T00:02:00Z"), timeZone: "Europe/Berlin" };
  it("with the time it is: drops a bracket or sentence that only states that time", () => {
    expect(withoutClockAsides("No hot water at any tap since this evening (Thu). … Local time Fri 01:02. Check-out 12:00 tomorrow (Sat 28 Nov).", clock)).toBe(
      "No hot water at any tap since this evening (Thu). … Check-out 12:00 tomorrow (Sat 28 Nov).",
    );
    expect(withoutClockAsides("Guest has two small kids. Local time: 01:02. Display shows F28.", clock)).toBe("Guest has two small kids. Display shows F28.");
    expect(withoutClockAsides("Local time Fri 01:02. Guest has two small kids.", clock)).toBe("Guest has two small kids.");
    expect(withoutClockAsides("Guest has two small kids. Local time is Friday 01:02", clock)).toBe("Guest has two small kids.");
    expect(withoutClockAsides("Cold at every tap.\nLocal time Fri 27 Nov, 01:02.\nCheck-out 12:00 tomorrow.", clock)).toBe("Cold at every tap.\nCheck-out 12:00 tomorrow.");
    // What the model reads now (`now: "Friday 27 November, 01:02"`), other orders, a zone, am/pm.
    expect(withoutClockAsides("Tom is coming. Now: Friday 27 November, 01:02. The guest knows.", clock)).toBe("Tom is coming. The guest knows.");
    expect(withoutClockAsides("Tom is coming. It is Friday 27 November, 01:02.", clock)).toBe("Tom is coming.");
    expect(withoutClockAsides("Current time: 01:02. Tom is coming.", clock)).toBe("Tom is coming.");
    expect(withoutClockAsides("Tom is coming. It's 1:04 am CET.", clock)).toBe("Tom is coming.");
    expect(withoutClockAsides("Tom is coming. Local time 01:02 on Fri 27 Nov.", clock)).toBe("Tom is coming.");
    expect(withoutClockAsides("Tom is on his way (it is 01:02 Thu local). The guest knows.", clock)).toBe("Tom is on his way. The guest knows.");
  });
  it("with the time it is: keeps every other time, byte for byte", () => {
    for (const t of [
      "Next guest check-in. Local time: 15:30.",
      "Tom is coming. Now: Friday 27 November, 15:30.",
      "Call the owner. It is 09:00 tomorrow (Sat 28 Nov).",
      "Check-out 12:00 tomorrow (Sat 28 Nov).",
      "No hot water since this evening (Thu). Check-out 12:00 tomorrow (Sat 28 Nov).",
      "Next guests arrive tomorrow at 16:00. Tom arrives at 01:43.",
      "As of 01:02, Tom is on his way.",
      "Local time of arrival 01:02.",
      "Check-in local time 01:02.",
      "The local time 01:02 is late for a visit.",
      "Tom is late (since 23:10, now 25 minutes over).",
      "Ask the guest (it’s due at 01:02).",
      "It's now 3 people in the flat.",
    ])
      expect(withoutClockAsides(t, clock)).toBe(t);
  });
  it("without the time, keeps the bracketed time", () => {
    expect(withoutClockAsides("Tom is on his way (it is 23:24 Thu local).")).toBe("Tom is on his way.");
    expect(withoutClockAsides("Guest has kids. Local time Fri 01:02.")).toBe("Guest has kids. Local time Fri 01:02.");
  });

  it("stores Fixie's escalation note without it, also in the hand-over ticket; a colleague's note as written", async () => {
    const s = services(orm);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
    const now = new Date();
    const note = `No hot water at any tap since this evening (Thu). Local time ${clockTime(now, "Europe/Berlin")}. Check-out 12:00 tomorrow (Sat 28 Nov).`;
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: true, note }, concierge, now);
    const clean = "No hot water at any tap since this evening (Thu). Check-out 12:00 tomorrow (Sat 28 Nov).";
    const notes = (await s.conversations.messages(conv.id, { includeInternal: true })).filter((m) => m.internal && m.role === "agent").map((m) => m.text);
    expect(notes).toContain(clean);
    const handover = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "guest_asked_for_person")!;
    expect(handover.description).toContain(`Agent's note: ${clean}`);

    // A colleague escalating through the api: what they typed stays.
    const conv2 = await s.conversations.findOrStart({ reservationId: "r2", channel: "app_chat" });
    const c2 = await s.cases.open({ conversationId: conv2.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
    await s.workflow.escalate({ caseId: c2.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false, note }, lena, now);
    const typed = (await s.conversations.messages(conv2.id, { includeInternal: true })).filter((m) => m.internal && m.role === "agent").map((m) => m.text);
    expect(typed).toContain(note);
  });

  it("gives the concierge the time as now, in plain words, never a localTime label", async () => {
    const { model, prompts } = scriptedModel([{ text: "OK." }]);
    const s = services(orm);
    const agents = new AgentsService(s.cases, s.tickets, s.workflow, model);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const stay = (await agents.modelDeps.concierge.stayContext({ conversationId: conv.id, reservationId: "r1" })) as unknown as Record<string, unknown>;
    expect(stay.now).toMatch(/^\w+day \d{1,2} \w+, \d\d:\d\d$/);
    expect("localTime" in stay).toBe(false);
    const staff = (await agents.modelDeps.staff.reservationContext("r1")) as unknown as Record<string, unknown>;
    expect(staff.now).toMatch(/^\w+day \d{1,2} \w+, \d\d:\d\d$/);
    expect("localTime" in staff).toBe(false);
    // The rules and the people keep the contract.
    expect((await agents.deps.concierge.stayContext({ conversationId: conv.id, reservationId: "r1" })).localTime).toMatch(/^\w+day \d\d:\d\d$/);

    const chat = new ChatService(agents, s.conversations);
    const reader = chat.turn(conv.id, "Hello").getReader();
    while (!(await reader.read()).done);
    const note = JSON.stringify(prompts[0]);
    expect(note).not.toContain("localTime");
    expect(note).toContain(`\\"now\\":\\"${nowText("Berlin").slice(0, -6)}`);
    expect(note).toMatch(/never state the current time/);
  });
});
