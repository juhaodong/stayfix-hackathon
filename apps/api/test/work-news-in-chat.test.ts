/**
 * Every change of the guest's line that is news about the work is also Fixie's message in
 * the chat, once per change, whatever the mode; not at escalation, not a time a colleague just wrote.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor, GuestStreamEvent, Message } from "@stayfix/contracts";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clockTime } from "../src/domain/time.js";
import { TeamSchema, UnitSchema } from "../src/entities/index.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { workProgress } from "../src/domain/guest-view.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { SlaSweeper } from "../src/sla/sla.sweeper.js";
import { StreamService } from "../src/stream/stream.service.js";
import { createTeam, createTestOrm, resetDb, services, equipmentOf } from "./db.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const MIN = 60_000;
const TZ = "Europe/Berlin";
const at = (d: Date) => clockTime(d, TZ);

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
  await em.flush();
});
afterEach(() => {
  vi.useRealTimers();
});

async function hotWater() {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  const guestSeen: GuestStreamEvent[] = [];
  // The guest's stream reads each event from the database in order, so it may trail `settle()` on a
  // loaded machine: `carried(id)` waits on the stream itself until it has carried that message.
  const waiting = new Map<string, () => void>();
  const sub = streams.guest$(conv.id).subscribe((e) => {
    guestSeen.push(e);
    if (e.type === "message") waiting.get(e.message.id)?.();
  });
  const carried = (id: string) =>
    new Promise<void>((resolve) => (guestSeen.some((e) => e.type === "message" && e.message.id === id) ? resolve() : waiting.set(id, resolve)));
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water at all", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false, note: "Pressure at 0.4 bar" }, concierge);
  const fix = tickets.find((t) => t.guestFacing)!;
  await settle();
  const visible = async (): Promise<Message[]> => (await s.conversations.messages(conv.id, { includeInternal: false })).filter((m) => m.role !== "guest");
  const updates = async () => (await visible()).filter((m) => m.kind === "update");
  const line = async () => (await s.workflow.guestCaseView(c.id)).guestStatus;
  const sweeper = new SlaSweeper(s.tickets);
  return { s, c, conv, fix, settle, visible, updates, line, sweeper, guestSeen, carried, stop: () => sub.unsubscribe() };
}

describe("the work's news in the chat", () => {
  it("accept → time → new time → passes → on hold → back → started → done: each change once, with the line's sentence", async () => {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    const { s, c, conv, fix, settle, visible, updates, line, sweeper, guestSeen, carried, stop } = await hotWater();
    // Escalation: the line is set, the concierge says it in its own turn; no update bubble.
    expect(await updates()).toEqual([]);

    const said: string[] = [];
    const step = async (work: () => Promise<unknown>) => {
      await work();
      await settle();
      const last = (await visible()).at(-1)!;
      said.push(last.text);
      expect(last.text).toBe(await line()); // the last thing in the chat is the line
      return last;
    };
    // Given to someone, not accepted yet: the line changes, no bubble (the guest hears it once accepted).
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
    await settle();
    // Passed to someone who has not accepted it: to do, the escalation's line, not "has your case".
    expect(await line()).toBe("Thanks for trying. I've asked for a technician to fix the boiler. I'll tell you here as soon as someone is on the way.");
    expect(await updates()).toEqual([]);
    await step(() => s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom));
    const eta = new Date(Date.now() + 30 * MIN);
    const first = await step(() => s.tickets.setEta(fix.id, { eta: eta.toISOString() }, tom));
    expect(first).toMatchObject({ role: "agent", audience: "everyone", kind: "update", author: null });
    const later = new Date(Date.now() + 50 * MIN);
    await step(() => s.tickets.setEta(fix.id, { eta: later.toISOString() }, tom));
    vi.setSystemTime(new Date(later.getTime() + MIN));
    await step(() => sweeper.sweep());
    // Two sweeps, retried syncs: nothing new.
    const before = (await updates()).length;
    await sweeper.sweep();
    await s.workflow.syncGuestStatus(c.id, { type: "system" });
    await s.workflow.syncGuestStatus(c.id, { type: "system" });
    await settle();
    expect(await updates()).toHaveLength(before);
    await step(() => s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Heat exchanger is cracked" }, tom));
    await step(() => s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom));
    await step(() => s.tickets.changeStatus(fix.id, { to: "in_progress" }, tom));
    expect(said).toEqual([
      "A technician has taken your case.",
      `The technician expects to arrive around ${at(eta)}.`,
      `New time: around ${at(later)} (it was ${at(eta)}).`,
      "The technician is running late. We're checking with them, and I'll write to you here.",
      "This is on hold for now. The time we gave you no longer holds. I'll write to you here when I know more.",
      "The technician is running late. We're checking with them, and I'll write to you here.",
      "The technician is working on it now.",
    ]);
    expect((await updates()).map((m) => m.text)).toEqual(said);

    // Done: the question, as before (the concierge has the conversation), not an update.
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await settle();
    const last = (await visible()).at(-1)!;
    expect(last).toMatchObject({ text: "The technician marked the boiler as fixed. Is the water hot now?" });
    expect(last.kind).toBeUndefined();

    // The guest's stream carried them as messages, and nothing of the team's.
    // The guest's stream has carried everything up to the last message: wait on it, not on time.
    await carried(last.id);
    stop();
    const streamed = guestSeen.flatMap((e) => (e.type === "message" ? [e.message] : []));
    expect(streamed.filter((m) => m.kind === "update").map((m) => m.text)).toEqual(said);
    const serialized = JSON.stringify(guestSeen);
    // the guest's group names the technician by first name and role ("Tom · technician"); never the surname or the reason.
    for (const secret of ["Maintenance Berlin", "property_management", "Weber", "0.4 bar", "Heat exchanger", "tom"]) expect(serialized, secret).not.toContain(secret);
    // The assistant's own messages: no author (a member would join the room by speaking).
    expect((await updates()).every((m) => m.author === null)).toBe(true);
  });

  it("a colleague answers and wrote the time first: no second bubble with that time; a hold is still said", async () => {
    const { s, conv, fix, settle, visible, updates, line } = await hotWater();
    await s.workflow.answerGuest(conv.id, { mode: "human", assigneeId: "lena" }, lena);
    await settle();
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    await settle();
    const eta = new Date(Date.now() + 25 * MIN);
    await s.conversations.post(conv.id, { role: "staff", text: `Good news, Anna: the technician will be with you around ${at(eta)}.`, audience: "everyone" }, lena);
    await s.tickets.setEta(fix.id, { eta: eta.toISOString() }, tom);
    await settle();
    expect(await line()).toBe(`The technician expects to arrive around ${at(eta)}.`);
    expect((await updates()).some((m) => m.text.includes(at(eta)))).toBe(false);
    expect((await visible()).at(-1)!.role).toBe("staff");
    // A different time is news again; a hold is always said. Mode is "human" throughout.
    const later = new Date(Date.now() + 70 * MIN);
    await s.tickets.setEta(fix.id, { eta: later.toISOString() }, tom);
    await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Part on order" }, tom);
    await settle();
    // A colleague answers: the facts only, no promise Fixie cannot keep.
    expect((await updates()).map((m) => m.text).slice(-2)).toEqual([`New time: around ${at(later)} (it was ${at(eta)}).`, "This is on hold for now. The time we gave you no longer holds."]);
    expect((await s.conversations.get(conv.id)).mode).toBe("human");
    // Done after a takeover: the question is asked in the chat too, so its answers count.
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await settle();
    expect((await visible()).at(-1)).toMatchObject({ role: "agent", text: "The technician marked the boiler as fixed. Is the water hot now?" });
  });

  it("a colleague's internal note with the time does not stop the bubble; nor does an old message", async () => {
    const { s, conv, fix, settle, updates } = await hotWater();
    const eta = new Date(Date.now() + 25 * MIN);
    await s.conversations.post(conv.id, { role: "staff", text: `Tom said ${at(eta)}`, audience: "team" }, lena);
    await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.setEta(fix.id, { eta: eta.toISOString() }, tom);
    await settle();
    expect((await updates()).map((m) => m.text)).toContain(`The technician expects to arrive around ${at(eta)}.`);
  });
});

const WITHDRAWN = "The time we gave you no longer holds. I'll write to you here when there is a new one.";
const helga: Actor = { type: "owner", ownerId: "o1", name: "Helga Test" };

describe("answers, withdrawn times, one click", () => {
  it("a Fixie update is no answer: the guest who asked still waits on the board", async () => {
    const { s, c, conv, fix, settle, updates } = await hotWater();
    await s.workflow.answerGuest(conv.id, { mode: "human", assigneeId: "lena" }, lena);
    await s.conversations.post(conv.id, { role: "staff", text: "Hi Anna, I'm Lena. I'm on it.", audience: "everyone" }, lena);
    await s.conversations.post(conv.id, { role: "guest", text: "Can they come after 3?", audience: "everyone" }, { type: "guest" });
    await s.tickets.take(fix.id, { assignee: "Tom Weber", eta: new Date(Date.now() + 40 * MIN).toISOString() }, tom);
    await settle();
    expect((await updates()).length).toBeGreaterThan(0);
    const cb = new CaseViewService(orm.em, noDocuments);
    const detail = await cb.detail(c.id, { staffId: "lena", name: "Lena Meyer" });
    expect(detail.card.needsYou?.reason).toBe("guest_waiting");
    expect((await cb.waitingGuests()).some((w) => w.conversationId === conv.id)).toBe(true);
  });

  it("given back after a time: the line and one message say the time no longer holds", async () => {
    const { s, fix, settle, updates, line } = await hotWater();
    await s.tickets.take(fix.id, { assignee: "Tom Weber", eta: new Date(Date.now() + 40 * MIN).toISOString() }, tom);
    await settle();
    await s.tickets.assign(fix.id, { assignee: null }, lena);
    await settle();
    expect(await line()).toBe(WITHDRAWN);
    expect((await updates()).at(-1)!.text).toBe(WITHDRAWN);
    expect((await s.workflow.guestCaseView((await s.tickets.get(fix.id)).caseId!)).statusIsEscalation).toBe(false);
    // Again with nothing between: no second identical bubble.
    await s.workflow.syncGuestStatus((await s.tickets.get(fix.id)).caseId!, { type: "system" });
    await settle();
    expect((await updates()).filter((m) => m.text === WITHDRAWN)).toHaveLength(1);
  });

  it("reassigned after a time: the time no longer holds, and nobody is said to have taken it", async () => {
    const { s, fix, settle, updates, line } = await hotWater();
    await s.tickets.take(fix.id, { assignee: "Tom Weber", eta: new Date(Date.now() + 40 * MIN).toISOString() }, tom);
    await settle();
    const before = (await updates()).length;
    await s.tickets.assign(fix.id, { assignee: "Erik Lange" }, lena);
    await settle();
    expect(await line()).toBe(WITHDRAWN);
    expect((await updates()).slice(before).map((m) => m.text)).toEqual([WITHDRAWN]);
    // The headline: "Delayed" (progress late), never "Help is on the way" over this line.
    expect((await s.workflow.guestCaseView((await s.tickets.get(fix.id)).caseId!)).progress).toBe("late");
  });

  it("reassigned with no time ever told: not accepted for the guest (no 'taken', no 'coming')", async () => {
    const { s, fix, settle, updates, line } = await hotWater();
    await s.tickets.take(fix.id, { assignee: "Tom Weber" }, tom);
    await settle();
    expect(await line()).toBe("A technician has taken your case.");
    const before = (await updates()).length;
    await s.tickets.assign(fix.id, { assignee: "Erik Lange" }, lena);
    await settle();
    // Passed to someone who has not accepted it: to do, the escalation's line, not "has your case".
    expect(await line()).toBe("Thanks for trying. I've asked for a technician to fix the boiler. I'll tell you here as soon as someone is on the way.");
    expect(await updates()).toHaveLength(before);
    expect((await s.workflow.guestCaseView((await s.tickets.get(fix.id)).caseId!)).progress).toBe("waiting");
    expect((await s.tickets.get(fix.id)).status).toBe("todo");
    // Erik takes it (one click): taken again and help is on the way. The guest's chat already
    // ends with "has taken your case" and nothing said otherwise since: no second identical bubble.
    await s.tickets.take(fix.id, { assignee: "Erik Lange" }, { type: "staff", staffId: "erik", name: "Erik Lange" });
    await settle();
    expect(await line()).toBe("A technician has taken your case.");
    expect(await updates()).toHaveLength(before);
    expect((await s.workflow.guestCaseView((await s.tickets.get(fix.id)).caseId!)).progress).toBe("coming");
  });

  it("guest view: a withdrawn time is Delayed", () => {
    expect(workProgress({ status: "acknowledged", eta: null }, false, { withdrawn: true })).toBe("late");
    expect(workProgress({ status: "todo", eta: null }, false, { withdrawn: true })).toBe("late");
    expect(workProgress({ status: "acknowledged", eta: null })).toBe("coming");
  });

  it("the owner's decision: the hold says it needs an approval, and the approval is the next news", async () => {
    const { s, c, fix, settle, updates, line } = await hotWater();
    await s.tickets.take(fix.id, { assignee: "Tom Weber", eta: new Date(Date.now() + 40 * MIN).toISOString() }, tom);
    await settle();
    await s.owners.estimate(fix.id, { amountEur: 850, note: "New heat exchanger" }, tom);
    await settle();
    const hold = "This needs an approval before the work can go on. The time we gave you no longer holds. I'll write to you here when I know more.";
    expect(await line()).toBe(hold);
    await s.owners.decide(fix.id, "o1", { approved: true, note: null }, helga);
    await settle();
    const approved = "The repair is approved. I'll tell you here when there is a time.";
    expect(await line()).toBe(approved);
    expect((await updates()).map((m) => m.text).slice(-2)).toEqual([hold, approved]);
    expect((await s.workflow.guestCaseView(c.id)).progress).toBe("coming"); // the headline follows the line, not "Delayed"
  });

  it("taking a job nobody has, with a time: one change, one message", async () => {
    const { s, fix, settle, updates } = await hotWater();
    await s.tickets.take(fix.id, { assignee: "Tom Weber", eta: new Date(Date.now() + 30 * MIN).toISOString() }, tom);
    await settle();
    const texts = (await updates()).map((m) => m.text);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toMatch(/^The technician expects to arrive around \d\d:\d\d\.$/);
    const timeline = (await s.tickets.timeline(fix.id)).map((e) => e.type);
    expect(timeline).toEqual(expect.arrayContaining(["ticket.assigned", "ticket.status_changed", "ticket.eta_set"]));
  });
});

