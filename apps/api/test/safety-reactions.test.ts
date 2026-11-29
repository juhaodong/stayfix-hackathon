/** Pins the hand-back and follow-up-times reactions on one event and on a burst of the same event for one case. */
import type { MikroORM } from "@mikro-orm/postgresql";
import { ORGANISATION_ID, type Actor, type DomainEvent } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MessageSchema, ReservationSchema } from "../src/entities/index.js";
import { FollowUpTimesReaction } from "../src/reactions/follow-up-times.reaction.js";
import { HandBackReaction } from "../src/reactions/hand-back.reaction.js";
import { createTeam, createTestOrm, legacyReservation, resetDb, services } from "./db.js";

const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const concierge: Actor = { type: "agent", agentId: "concierge" };
const dispatcher: Actor = { type: "agent", agentId: "dispatcher" };
const BURST = 5;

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
  await createTeam(em, { manager: ORGANISATION_ID, id: "t_gc", kind: "guest_communication", name: "Guest Communication", city: null, leadId: null, onDutyId: "lena", about: null, people: [{ id: "lena", name: "Lena Meyer" }] });
  await createTeam(em, { manager: ORGANISATION_ID, id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", leadId: null, onDutyId: null, about: null, people: [{ id: "tom", name: "Tom Weber" }] });
  await em.flush();
});

async function escalated() {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water in the shower.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  return { s, conv, c, fix: tickets.find((t) => t.guestFacing)! };
}

const statusChanged = (published: DomainEvent[], caseId: string, to: string) => published.find((e) => e.type === "case.status_changed" && e.caseId === caseId && e.to === to)!;

describe("hand-back", () => {
  async function takenOver() {
    const w = await escalated();
    await w.s.workflow.answerGuest(w.conv.id, { mode: "human", assigneeId: "lena" }, lena);
    expect((await w.s.conversations.get(w.conv.id)).mode).toBe("human");
    const reaction = new HandBackReaction(orm.em, w.s.bus, w.s.conversations, w.s.workflow);
    await w.s.workflow.resolve({ caseId: w.c.id, guestConfirmed: false }, lena);
    const e = statusChanged(w.s.published, w.c.id, "resolved");
    const mark = w.s.published.length;
    const after = () => w.s.published.slice(mark);
    const backLines = async () => (await orm.em.fork().find(MessageSchema, { conversation: w.conv.id, role: "system", text: "Fixie is back to help." })).length;
    return { ...w, reaction, e, after, backLines };
  }

  it("one resolve: the room goes back to Fixie, said once", async () => {
    const w = await takenOver();
    await w.reaction.handle(w.e);
    expect((await w.s.conversations.get(w.conv.id)).mode).toBe("agent");
    expect(w.after().filter((e) => e.type === "conversation.mode_changed")).toMatchObject([{ from: "human", to: "agent", actor: { type: "system" } }]);
    expect(await w.backLines()).toBe(1);
  });

  it("a burst of the same event for one case hands back once: one mode change, one line", async () => {
    const w = await takenOver();
    await Promise.all(Array.from({ length: BURST }, () => w.reaction.handle(w.e)));
    expect((await w.s.conversations.get(w.conv.id)).mode).toBe("agent");
    expect(w.after().filter((e) => e.type === "conversation.mode_changed")).toHaveLength(1);
    expect(await w.backLines()).toBe(1);
  });

  it("another case of the conversation still open: the colleague keeps the room", async () => {
    const w = await takenOver();
    await w.s.cases.setStatus(w.c.id, "in_progress", lena);
    const other = await w.s.cases.open({ conversationId: w.conv.id, playbookId: "wifi_down", summary: "Wi-Fi not working" }, concierge);
    await w.s.cases.setStatus(w.c.id, "resolved", lena);
    expect(other.status).not.toBe("resolved");
    await w.reaction.handle(statusChanged(w.s.published.slice().reverse(), w.c.id, "resolved"));
    expect((await w.s.conversations.get(w.conv.id)).mode).toBe("human");
  });

  it("an event whose case was reopened since does nothing", async () => {
    const w = await takenOver();
    await w.s.cases.setStatus(w.c.id, "in_progress", lena);
    await w.reaction.handle(w.e);
    expect((await w.s.conversations.get(w.conv.id)).mode).toBe("human");
    expect(w.after().filter((e) => e.type === "conversation.mode_changed")).toHaveLength(0);
  });
});

describe("follow-up times", () => {
  async function withCheck() {
    const em = orm.em.fork();
    em.create(ReservationSchema, legacyReservation({ id: "r_next", code: "R-NEXT", unit: "u1", guest: { name: "Next Guest", language: "de" }, checkIn: new Date(Date.now() + 30 * 3_600_000), checkOut: new Date(Date.now() + 78 * 3_600_000), status: "upcoming" }));
    await em.flush();
    const w = await escalated();
    const { opened } = await w.s.workflow.dispatch(w.c.id, dispatcher);
    const check = opened.find((t) => t.playbookStep === "precheck_next_arrival")!;
    expect(check).toBeDefined();
    const reaction = new FollowUpTimesReaction(w.s.bus, w.s.tickets);
    await w.s.tickets.assign(w.fix.id, { assignee: "Tom Weber" }, tom);
    const eta = new Date(Date.now() + 26 * 3_600_000);
    await w.s.tickets.setEta(w.fix.id, { eta: eta.toISOString() }, tom);
    const e = w.s.published.findLast((x) => x.type === "ticket.eta_set")!;
    const mark = w.s.published.length;
    const dueSets = () => w.s.published.slice(mark).filter((x) => x.type === "ticket.due_set" && x.ticketId === check.id);
    return { ...w, check, reaction, e, eta, dueSets, mark };
  }

  it("one eta on the repair moves the check to half an hour after it, as the dispatcher", async () => {
    const w = await withCheck();
    const before = (await w.s.tickets.get(w.check.id)).dueAt;
    await w.reaction.handle(w.e);
    const after = (await w.s.tickets.get(w.check.id)).dueAt!;
    expect(after).not.toBe(before);
    expect(new Date(after).getTime()).toBe(w.eta.getTime() + 30 * 60_000);
    expect(w.dueSets()).toHaveLength(1);
    expect(w.dueSets()[0]).toMatchObject({ actor: dispatcher });
    expect(w.s.published.slice(w.mark).filter((x) => x.type === "ticket.due_set" && x.ticketId !== w.check.id)).toHaveLength(0);
  });

  it("the same event again changes nothing", async () => {
    const w = await withCheck();
    await w.reaction.handle(w.e);
    await w.reaction.handle(w.e);
    expect(w.dueSets()).toHaveLength(1);
    expect(await w.reaction.retime(w.c.id)).toBe(0);
  });

  it("a burst of the same event for one case writes the check's due time once", async () => {
    const w = await withCheck();
    await Promise.all(Array.from({ length: BURST }, () => w.reaction.handle(w.e)));
    const after = (await w.s.tickets.get(w.check.id)).dueAt!;
    expect(new Date(after).getTime()).toBe(w.eta.getTime() + 30 * 60_000);
    expect(w.dueSets()).toHaveLength(1);
  });

  it("a burst of different triggers for one case (created, assigned, eta) writes the check's due time once", async () => {
    const w = await withCheck();
    const triggers = w.s.published.filter((x) => (x.type === "ticket.created" || x.type === "ticket.assigned" || x.type === "ticket.eta_set") && "caseId" in x && x.caseId === w.c.id);
    expect(triggers.length).toBeGreaterThanOrEqual(3);
    await Promise.all(triggers.map((x) => w.reaction.handle(x)));
    expect(new Date((await w.s.tickets.get(w.check.id)).dueAt!).getTime()).toBe(w.eta.getTime() + 30 * 60_000);
    expect(w.dueSets()).toHaveLength(1);
  });
});
