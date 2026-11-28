/** One group per case. The read side's group, a technician in it, and what the guest's stream may carry. */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor, GuestStreamEvent } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { HANDOVER_STEP } from "../src/domain/case-workflow.service.js";
import { TeamSchema } from "../src/entities/index.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { activityOf } from "../src/read/case-view/group.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { StreamService } from "../src/stream/stream.service.js";
import { createTeam, createTestOrm, resetDb, services } from "./db.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const lena = { type: "staff", staffId: "lena", name: "Lena Meyer" } as const;
// A technician in the console: a staff actor.
const tom = { type: "staff", staffId: "tom", name: "Tom Weber" } as const;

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
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }, { id: "jonas", name: "Jonas Becker" }], onDutyId: "lena", leadId: "jonas" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", people: [{ id: "tom", name: "Tom Weber" }] });
  await em.flush();
});

/** Anna's boiler: escalated, the repair is the job she waits for. */
async function boiler(opts: { person?: boolean } = {}) {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water in the shower.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: !!opts.person }, concierge);
  await settle();
  const repair = (await s.tickets.list({ caseId: c.id })).find((t) => t.guestFacing && t.team === "property_management")!;
  return { s, settle, conv, c, repair };
}

it("lists each group with its last message, and counts only what others wrote after the viewer", () => {
  const at = (m: number) => new Date(Date.UTC(2026, 10, 27, 14, m));
  const msgs = [
    { role: "guest" as const, text: "No hot water.", audience: "everyone", createdAt: at(0), author: null },
    { role: "staff" as const, text: "I'm on it.", audience: "everyone", createdAt: at(1), author: { id: "lena", name: "Lena Meyer" } },
    { role: "agent" as const, text: "Tom Weber (Maintenance Berlin) took “No hot water” and joined the room.", audience: "team", createdAt: at(2), author: { id: "fixie", name: "Fixie" } },
    { role: "staff" as const, text: "On my way, **ring** at 5.", audience: "everyone", createdAt: at(3), author: { id: "tom", name: "Tom Weber" } },
    { role: "system" as const, text: "Notice", audience: "everyone", createdAt: at(4), author: null },
  ];
  const forLena = activityOf("conv", msgs, { staffId: "lena" }, "Anna Test");
  // Fixie's relay line and StayFix's own line are neither the last message nor unread.
  expect(forLena.last).toEqual({ who: "Tom", text: "On my way, ring at 5.", at: at(3).toISOString(), teamOnly: false });
  expect(forLena.unreadAt).toEqual([at(3).toISOString()]);
  const forJonas = activityOf("conv", msgs, { staffId: "jonas" }, "Anna Test");
  expect(forJonas.unreadAt).toEqual([at(3), at(1), at(0)].map((d) => d.toISOString()));
  expect(activityOf("conv", msgs, { staffId: "tom" }, "Anna Test").last?.who).toBe("You");
});

it("puts the board's rows in groups: each card carries its conversation's activity", async () => {
  const { s, conv, c } = await boiler();
  await new ConversationsController(s.conversations, s.workflow).post(conv.id, { text: "Hi Anna, I'm Lena.", audience: "everyone" }, lena);
  const board = await new CaseViewService(orm.em, noDocuments).board({ scope: "all" }, { staffId: "jonas", name: "Jonas Becker" });
  const card = [...board.needsYou, ...(board.waitingForOthers ?? []), ...board.onTrack].find((x) => x.caseId === c.id)!;
  expect(card.activity).toMatchObject({ conversationId: conv.id, last: { who: "Lena", text: "Hi Anna, I'm Lena.", teamOnly: false } });
  expect(card.activity!.unreadAt.length).toBeGreaterThanOrEqual(2);
});

it("shows who is in the group and what the work did: the technician joins visibly, the owner never joins (their answer is a line)", async () => {
  const { s, settle, c, repair } = await boiler();
  const cb = new CaseViewService(orm.em, noDocuments);
  await s.tickets.assign(repair.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(repair.id, { to: "acknowledged" }, tom);
  await s.tickets.setEta(repair.id, { eta: new Date(Date.now() + 40 * 60_000).toISOString() }, tom);
  await settle();
  let d = await cb.detail(c.id, { staffId: "lena", name: "Lena Meyer" });
  expect(d.group!.members.map((m) => [m.name, m.role, m.side])).toEqual([
    ["Anna Test", "guest", "guest"],
    ["Fixie", "AI assistant", "fixie"],
    ["Tom Weber", "technician", "team"],
  ]);
  // A lead in the group is named by the team they lead, not "operations lead".
  await s.conversations.setMember(d.conversationId, { id: "jonas", name: "Jonas Becker" }, true, { type: "staff", staffId: "jonas", name: "Jonas Becker" });
  const withLead = await cb.detail(c.id, { staffId: "lena", name: "Lena Meyer" });
  expect(withLead.group!.members.find((m) => m.name === "Jonas Becker")?.role).toBe("Guest Communication lead");
  const work = d.group!.events.filter((e) => e.kind === "work").map((e) => e.text);
  expect(work.some((t) => /^Tom Weber accepted /.test(t))).toBe(true);
  expect(work.some((t) => /^Tom Weber arrives \d\d:\d\d$/.test(t))).toBe(true);
  expect(d.group!.jobs!.find((j) => j.ticketId === repair.id)).toMatchObject({ assignee: "Tom Weber", status: "acknowledged" });

  // The group is named by its place and the case's own number.
  expect(d.card.caseKey).toMatch(/^C-\d+$/);

  // An estimate above Helga's limit: the owner never joins the group; the approval is a decision where it arose,
  // and the owner's answer is a line for everyone.
  await s.owners.estimate(repair.id, { amountEur: 640 }, tom);
  await settle();
  d = await cb.detail(c.id, { staffId: "lena", name: "Lena Meyer" });
  expect(d.group!.members.some((m) => m.side === "owner")).toBe(false);
  const onHold = d.group!.events.find((e) => e.kind === "work" && /on hold/.test(e.text));
  expect(onHold).toBeTruthy();
  const decision = d.group!.events.find((e) => e.kind === "decision");
  if (decision) expect(decision.calloutKey).not.toBe(d.fix.lead);
  await s.owners.decide(repair.id, "o1", { approved: true, note: "Go ahead" }, { type: "owner", ownerId: "o1", name: "Helga Test" });
  await settle();
  d = await cb.detail(c.id, { staffId: "lena", name: "Lena Meyer" });
  expect(d.group!.events.filter((e) => e.kind === "owner").map((e) => e.text)).toContain("Helga Test approved €640: “Go ahead”");
  expect(d.group!.members.some((m) => m.side === "owner")).toBe(false);
});

it("lets a technician speak in the group without taking over the guest's answers", async () => {
  const { s, settle, conv, c, repair } = await boiler({ person: true });
  await s.tickets.assign(repair.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(repair.id, { to: "acknowledged" }, tom);
  await settle();
  await new ConversationsController(s.conversations, s.workflow).post(conv.id, { text: "I'm on my way, I'll ring at the door.", audience: "everyone" }, tom);
  await settle();
  const after = await s.conversations.get(conv.id);
  // Fixie still answers the guest, the person she asked for is still to come, guest communication's work is untouched.
  expect(after.mode).toBe("agent");
  expect(after.assigneeId).toBeNull();
  const tickets = await s.tickets.list({ caseId: c.id });
  expect(tickets.find((t) => t.playbookStep === HANDOVER_STEP)?.status).not.toBe("done");
  expect(tickets.filter((t) => t.team === "guest_communication").every((t) => t.assignee !== "Tom Weber")).toBe(true);
  // A colleague of guest communication who writes still answers.
  await new ConversationsController(s.conversations, s.workflow).post(conv.id, { text: "Hi Anna, I'm Lena.", audience: "everyone" }, lena);
  await settle();
  expect((await s.conversations.get(conv.id)).mode).toBe("assisted");
});

it("keeps the guest's group guest-safe: no team note, amount, surname or contact reaches the guest's stream", async () => {
  const { s, settle, conv, repair } = await boiler();
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  const seen: GuestStreamEvent[] = [];
  const sub = streams.guest$(conv.id).subscribe((e) => seen.push(e));
  await s.tickets.assign(repair.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(repair.id, { to: "acknowledged" }, tom);
  await s.tickets.setEta(repair.id, { eta: new Date(Date.now() + 40 * 60_000).toISOString() }, tom);
  await s.conversations.post(conv.id, { role: "staff", text: "Secret: the heat exchanger costs €980, call Tom on +49 170 1234567", audience: "team", author: { id: "tom", name: "Tom Weber" } }, tom);
  await s.tickets.changeStatus(repair.id, { to: "blocked", reason: "Part costs €980, ordering from tom.weber@example.com" }, tom);
  await s.owners.estimate(repair.id, { amountEur: 980 }, tom);
  await new ConversationsController(s.conversations, s.workflow).post(conv.id, { text: "I'm waiting for a part.", audience: "everyone" }, tom);
  await settle(400);
  await vi.waitFor(() => expect(seen.some((e) => e.type === "case" && e.case.group?.events.some((x) => x.kind === "on_hold"))).toBe(true), { timeout: 10_000, interval: 20 });
  const snapshot = await streams.guestSnapshot(conv.id);
  sub.unsubscribe();

  const all = JSON.stringify([seen, snapshot]);
  expect(all).not.toContain("Secret");
  expect(all).not.toMatch(/€|\b980\b/);
  expect(all).not.toContain("Weber");
  expect(all).not.toContain("Helga");
  expect(all).not.toMatch(/@example\.com|\+49/);
  expect(all).not.toContain("Maintenance Berlin");
  expect(all).not.toContain(repair.key);
  // The group the guest sees: first names and roles, the work's facts.
  const group = snapshot.case!.group!;
  expect(group.members).toEqual(
    expect.arrayContaining([
      { name: "Anna", role: "guest", side: "guest" },
      { name: "Fixie", role: "assistant", side: "fixie" },
      { name: "Tom", role: "technician", side: "team" },
    ]),
  );
  // The owner is never in the guest's group; the group is named by the street and the case's number.
  expect(group.members.some((m) => m.side === "owner")).toBe(false);
  expect(group.name).toMatch(/^Test 1 · C-\d+$/);
  expect(group.events.map((e) => e.kind)).toEqual(expect.arrayContaining(["accepted", "arrives", "on_hold"]));
  expect(group.events.every((e) => e.who === null || e.who === "Tom")).toBe(true);
});
