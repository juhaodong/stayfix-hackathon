/**
 * Through the database: who a case waits for comes from the room's events (who was pulled in),
 * a lead sees a colleague's guest once it waited 20 minutes, a team lead only for their own team's
 * work, the panel's header and banner say whose move it is, and "Who takes this?" tells a person's load.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { ReservationSchema, TeamSchema, UnitSchema } from "../src/entities/index.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { createTeam, createTestOrm, resetDb, services, legacyUnit, legacyReservation } from "./db.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const jonasActor: Actor = { type: "staff", staffId: "jonas", name: "Jonas Becker" };
const LENA = { staffId: "lena", name: "Lena Meyer" };
const JONAS = { staffId: "jonas", name: "Jonas Becker" };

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
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", people: [{ id: "jonas", name: "Jonas Becker" }, { id: "tom", name: "Tom Weber" }], leadId: "jonas" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }, { id: "mia", name: "Mia Fischer" }], onDutyId: "lena" });
  await createTeam(em, { manager: "m_partner", id: "t_pm", kind: "property_management", name: "Partner Maintenance", city: "Berlin", people: [{ id: "pia", name: "Pia Kurz" }] });
  // A partner's apartment with a guest in house, and a second Arbio guest.
  em.create(UnitSchema, legacyUnit({ id: "u3", code: "U3", name: "Unit u3", building: "b1", owner: "o1", manager: "m_partner", city: "Berlin", floor: 2, bedrooms: 1, maxGuests: 2, access: { type: "keypad", instructions: "x" }, wifi: { ssid: "t" }, appliances: [], houseRules: [], notes: null }));
  const day = 86_400_000;
  for (const [id, unit, name] of [["r2", "u2", "Ben Test"], ["r3", "u3", "Cleo Test"]] as const) {
    em.create(ReservationSchema, legacyReservation({ id, code: id.toUpperCase(), unit, guest: { name, email: `${id}@example.com`, language: "en" }, checkIn: new Date(Date.now() - day), checkOut: new Date(Date.now() + 2 * day), guests: 2, channel: "direct", status: "in_house", purpose: "leisure" }));
  }
  await em.flush();
});

/** A guest asks for a person: Fixie pulls Lena (on duty) into the room. */
async function askedForPerson(reservationId = "r1") {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId, channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water. Can I talk to a real person?", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: true }, concierge);
  return { s, conv, c, cb: new CaseViewService(orm.em, noDocuments) };
}

it("puts the guest under 'Needs you now' only for the colleague asked; a lead sees it after 20 minutes, said so", async () => {
  const { s, c, cb } = await askedForPerson();
  // Tom has the boiler: what is left is the guest's wait.
  const fix = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "fix_boiler")!;
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, { type: "staff", staffId: "tom", name: "Tom Weber" });
  const now = new Date();
  // Lena was asked: hers, and the panel says so; the banner's facts name her.
  const lena = await cb.board({ scope: "all", team: "guest_communication" }, LENA, now);
  expect(lena.needsYou.map((x) => x.caseId)).toEqual([c.id]);
  const lenaPanel = await cb.detail(c.id, LENA, { team: "guest_communication" }, now);
  expect(lenaPanel).toMatchObject({ status: "Waiting for you", pulledIn: { id: "lena", name: "Lena Meyer" } });

  // Jonas (ops lead, no team): Lena's, with who and since when; the header names her.
  const jonas = await cb.board({ scope: "all" }, JONAS, now);
  expect(jonas.needsYou.map((x) => x.caseId)).not.toContain(c.id);
  expect(jonas.waitingForOthers?.find((x) => x.caseId === c.id)).toMatchObject({ next: "other", waitingFor: { name: "Lena" }, needsYou: { reason: "guest_waiting" } });
  expect((await cb.detail(c.id, JONAS, {}, now)).status).toBe("Waiting for Lena");

  // 25 minutes on, nobody has answered: it reaches him, and the row says why.
  const later = new Date(now.getTime() + 25 * 60_000);
  const jonasLater = await cb.board({ scope: "all" }, JONAS, later);
  const card = jonasLater.needsYou.find((x) => x.caseId === c.id)!;
  expect(card).toMatchObject({ next: "you", line: "Lena has not answered for 25 min." });
  expect(card.needsYou?.body).toMatch(/^Lena has not answered for 25 min\. /);
  expect((await cb.detail(c.id, JONAS, {}, later)).status).toBe("Waiting for you");

  // As the maintenance lead (his own team), a guest communication wait is not his to chase.
  const asLead = await cb.board({ scope: "all", team: "property_management" }, JONAS, later);
  expect(asLead.waitingForOthers?.map((x) => x.caseId)).toContain(c.id);
});

it("once a colleague writes to the guest nobody is 'asked' any more, and the guest waits for that colleague", async () => {
  const { s, conv, c, cb } = await askedForPerson();
  await s.conversations.setMember(conv.id, { id: "jonas", name: "Jonas Becker" }, true, jonasActor);
  await s.conversations.setMode(conv.id, { mode: "assisted", assigneeId: "jonas", assigneeName: "Jonas Becker" }, jonasActor);
  await s.conversations.post(conv.id, { role: "staff", text: "Hi Anna, Jonas here.", audience: "everyone", author: { id: "jonas", name: "Jonas Becker" } }, jonasActor);
  await s.conversations.post(conv.id, { role: "guest", text: "When does someone come?", audience: "everyone" }, { type: "guest" });
  const panel = await cb.detail(c.id, LENA, { team: "guest_communication" });
  expect(panel.pulledIn).toBeNull();
  const lena = await cb.board({ scope: "all", team: "guest_communication" }, LENA);
  expect(lena.waitingForOthers?.find((x) => x.caseId === c.id)?.waitingFor?.name).toBe("Jonas");
  expect((await cb.board({ scope: "all" }, JONAS)).needsYou.map((x) => x.caseId)).toContain(c.id);
});

it("says a colleague's real load on 'Who takes this?'", async () => {
  const { s, cb } = await askedForPerson();
  // A guest communication job nobody has taken, in a case of its own.
  const t = await s.tickets.create({ caseId: null, title: "Call the guest back", description: "Call the guest back about the invoice.", team: "guest_communication", scope: { kind: "unit", unitId: "u2" }, priority: "p3", slaMinutes: 60, playbookStep: null, guestFacing: false }, jonasActor);
  const d = await cb.detail(t.caseId!, JONAS);
  const callout = d.fix.callouts.find((x) => x.kind === "unassigned");
  // Lena has Anna waiting for her: never "No open work right now".
  expect(callout?.kind === "unassigned" && callout.candidates).toEqual([
    { id: "mia", name: "Mia Fischer", note: "No open work right now" },
    { id: "lena", name: "Lena Meyer", note: "1 guest waiting" },
  ]);
});

it("a job marked done that the guest says is not fixed needs the worker's team and the ops lead, and waits for the worker for others", async () => {
  const s = services(orm);
  const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  const fix = tickets.find((t) => t.playbookStep === "fix_boiler")!;
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
  // "No, still not working": the concierge reports it, the same job comes back to Tom.
  await s.conversations.post(conv.id, { role: "guest", text: "No, still not working.", audience: "everyone" }, { type: "guest" });
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false, note: "Guest says it's still not working after the fix" }, concierge);
  expect((await s.tickets.get(fix.id)).status).toBe("todo");

  const cb = new CaseViewService(orm.em, noDocuments);
  const jonas = (await cb.board({ scope: "all" }, JONAS)).needsYou.find((x) => x.caseId === c.id);
  expect(jonas).toMatchObject({ next: "you", needsYou: { reason: "not_fixed" } });
  expect(jonas!.line).toMatch(/^Anna says it is not fixed\. Tom marked it done at \d\d:\d\d\.$/);
  // Lena (guest communication): it waits for Tom.
  const lena = await cb.board({ scope: "all", team: "guest_communication" }, LENA);
  expect(lena.waitingForOthers?.find((x) => x.caseId === c.id)).toMatchObject({ waitingFor: { name: "Tom" } });
  expect((await cb.detail(c.id, LENA, { team: "guest_communication" })).status).toBe("Waiting for Tom");
  // Tom accepts it again: the next move happened.
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  expect((await cb.board({ scope: "all" }, JONAS)).needsYou.find((x) => x.caseId === c.id)?.needsYou?.reason).not.toBe("not_fixed");
});

const pause = (ms = 20) => new Promise((r) => setTimeout(r, ms));

it("puts a waiting conversation without a case among the guests waiting, longest first (not ahead of them)", async () => {
  const { s, c, cb } = await askedForPerson("r1");
  await pause();
  // Ben writes in a room Lena answers, with no case: a card of its own, later than Anna's ask.
  const conv = await s.conversations.findOrStart({ reservationId: "r2", channel: "app_chat" });
  await s.conversations.setMember(conv.id, { id: "lena", name: "Lena Meyer" }, true, { type: "staff", staffId: "lena", name: "Lena Meyer" });
  await s.conversations.setMode(conv.id, { mode: "assisted", assigneeId: "lena", assigneeName: "Lena Meyer" }, { type: "staff", staffId: "lena", name: "Lena Meyer" });
  await s.conversations.post(conv.id, { role: "guest", text: "Where do I park?", audience: "everyone" }, { type: "guest" });
  const lena = await cb.board({ scope: "all", team: "guest_communication" }, LENA);
  expect(lena.needsYou.map((x) => x.conversationId ?? x.caseId)).toEqual([c.id, conv.id]);
});

it("counts a guest who says it is not fixed and waits for a person for guest communication's board", async () => {
  const { s, conv, c, cb } = await askedForPerson();
  const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
  const fix = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "fix_boiler")!;
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  expect((await s.tickets.get(fix.id)).status).toBe("todo");
  void conv;
  // "Not fixed" ranks first for the case, the guest still waits: the team board lists it.
  const team = await cb.board({ scope: "all", teamId: "t_c" }, LENA);
  expect([...team.needsYou, ...(team.waitingForOthers ?? []), ...team.onTrack].map((x) => x.caseId)).toContain(c.id);
});

it("reopens done work only on the guest's 'still not working', with the cause on the event", async () => {
  const { s, c } = await askedForPerson();
  const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
  const fix = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "fix_boiler")!;
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
  // The guest only asks for a person again: the done job stays done.
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: true }, concierge);
  expect((await s.tickets.get(fix.id)).status).toBe("done");
  // A colleague escalates the case again: still done.
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, jonasActor);
  expect((await s.tickets.get(fix.id)).status).toBe("done");
  // The guest says it still does not work: it comes back, and the event says why.
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  expect((await s.tickets.get(fix.id)).status).toBe("todo");
  const reopened = s.published.filter((e) => e.type === "ticket.status_changed" && e.ticketId === fix.id && e.to === "todo").at(-1);
  expect(reopened).toMatchObject({ from: "done", cause: "guest_not_fixed" });
});

it("counts load within the viewer's manager, only real pull-ins and guests still waiting", async () => {
  await askedForPerson("r1"); // Arbio's guest waits for Lena
  const partner = await askedForPerson("r3"); // the partner's guest waits for Lena
  // Ben's room: Lena joined by herself, the guest was answered: not waiting for her.
  const s = partner.s;
  const ben = await s.conversations.findOrStart({ reservationId: "r2", channel: "app_chat" });
  await s.conversations.setMember(ben.id, { id: "lena", name: "Lena Meyer" }, true, { type: "staff", staffId: "lena", name: "Lena Meyer" });
  // A guest communication job nobody has taken, on the partner's apartment.
  const t = await s.tickets.create({ caseId: null, title: "Call the guest back", description: "Call back.", team: "guest_communication", scope: { kind: "unit", unitId: "u3" }, priority: "p3", slaMinutes: 60, playbookStep: null, guestFacing: false }, jonasActor);
  const cb = partner.cb;
  const note = async (manager?: string) => {
    const d = await cb.detail(t.caseId!, { staffId: "katrin", name: "Katrin Huber" }, manager ? { manager } : {});
    const callout = d.fix.callouts.find((x) => x.kind === "unassigned");
    return callout?.kind === "unassigned" ? callout.candidates.find((x) => x.name === "Lena Meyer")?.note : undefined;
  };
  expect(await note("m_partner")).toBe("1 guest waiting");
  expect(await note()).toBe("2 guests waiting");
});

it("everyone asked is asked, and after 20 minutes the whole guest communication team has it", async () => {
  const { s, conv, c, cb } = await askedForPerson();
  await s.conversations.setMember(conv.id, { id: "mia", name: "Mia Fischer" }, true, concierge);
  const now = new Date();
  const mia = { staffId: "mia", name: "Mia Fischer" };
  expect((await cb.board({ scope: "all", team: "guest_communication" }, mia, now)).needsYou.map((x) => x.caseId)).toContain(c.id);
  expect((await cb.detail(c.id, mia, { team: "guest_communication" }, now)).askedToAnswer?.map((x) => x.id)).toEqual(["lena", "mia"]);
  // Mia leaves; 25 minutes on, nobody answered: she has it again as one of the team.
  await s.conversations.setMember(conv.id, { id: "mia", name: "Mia Fischer" }, false, { type: "staff", staffId: "mia", name: "Mia Fischer" });
  const later = new Date(now.getTime() + 25 * 60_000);
  expect((await cb.board({ scope: "all", team: "guest_communication" }, mia, now)).waitingForOthers?.map((x) => x.caseId)).toContain(c.id);
  const card = (await cb.board({ scope: "all", team: "guest_communication" }, mia, later)).needsYou.find((x) => x.caseId === c.id);
  expect(card?.line).toBe("Lena has not answered for 25 min.");
});

it("gives Jonas a partner's work that needs someone as the partner's, and Katrin as hers", async () => {
  const s = services(orm);
  const t = await s.tickets.create({ caseId: null, title: "Leak under the sink", description: "Water under the sink.", team: "property_management", scope: { kind: "unit", unitId: "u3" }, priority: "p2", slaMinutes: 60, playbookStep: null, guestFacing: false }, jonasActor);
  const cb = new CaseViewService(orm.em, noDocuments);
  const jonas = await cb.board({ scope: "all" }, JONAS);
  expect(jonas.needsYou.map((x) => x.caseId)).not.toContain(t.caseId);
  expect(jonas.waitingForOthers?.find((x) => x.caseId === t.caseId)?.waitingFor).toMatchObject({ name: "Partner Homes", text: "Partner Homes, nobody yet" });
  const katrin = await cb.board({ scope: "all", manager: "m_partner" }, { staffId: "katrin", name: "Katrin Huber" });
  expect(katrin.needsYou.map((x) => x.caseId)).toContain(t.caseId);
});
