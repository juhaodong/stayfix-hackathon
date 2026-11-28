/**
 * Cards that say which case, "mine" for who assigns, assigned is not accepted, room lines by Fixie,
 * the copilot's brief, intake questions not asked twice, an apartment's earlier jobs.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { intakeState, nextIntakeQuestion } from "@stayfix/agents";
import type { Actor } from "@stayfix/contracts";
import { getPlaybook } from "@stayfix/playbook";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { ChatService } from "../src/chat/chat.service.js";
import { CopilotService } from "../src/copilot/copilot.service.js";
import { SuggestionsService } from "../src/domain/suggestions.service.js";
import { TeamSchema, UnitSchema } from "../src/entities/index.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTeam, createTestOrm, resetDb, services, equipmentOf } from "./db.js";
import { scriptedModel } from "./mock-model.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const lena = { type: "staff", staffId: "lena", name: "Lena Meyer" } as const;
const jonas: Actor = { type: "staff", staffId: "jonas", name: "Jonas Becker" };
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };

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
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_b", kind: "cleaning", name: "Cleaning Berlin", city: "Berlin" });
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Junkers Cerapur", selfHelpSteps: ["Press reset."] }]);
  await em.flush();
});

async function hotWater() {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "There is no hot water in the shower.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  await settle();
  const fix = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "fix_boiler")!;
  return { s, settle, conv, c, fix, cb: new CaseViewService(orm.em, noDocuments) };
}

it("1. names the case and where on the card; the need, with the job's title, in the body", async () => {
  const { s, settle, c, fix, cb } = await hotWater();
  const suggestions = new SuggestionsService(orm.em, s.bus, s.tickets, s.relocation);
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "in_progress" }, tom);
  await settle();
  await suggestions.propose(c.id, { kind: "status", ticketKey: fix.key, to: "done" }, "Tom wrote it works.", { type: "agent", agentId: "dispatcher" });
  const card = (await cb.board({ scope: "all" }, { staffId: "lena", name: "Lena Meyer" })).needsYou.find((x) => x.caseId === c.id)!;
  expect(card.needsYou).toMatchObject({ reason: "decision", headline: "No hot water, Unit u1", body: `Fixie suggests marking “${fix.title}” done.` });
  expect(JSON.stringify(card)).not.toContain(fix.key);
  // The panel's callout carries the suggestion's own title, with the job's title.
  const d = await cb.detail(c.id, { staffId: "lena", name: "Lena Meyer" });
  expect(d.fix.callouts.find((x) => x.kind === "suggestion")).toMatchObject({ title: `Fixie suggests marking “${fix.title}” done` });
});

it("1. a fixed problem with open work names the job that nobody has taken", async () => {
  const { s, settle, c, fix, cb } = await hotWater();
  await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
  const check = await s.tickets.create({ caseId: c.id, title: "Inspect the boiler", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, concierge);
  await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, concierge);
  await settle();
  const card = (await cb.board({ scope: "all" }, { staffId: "jonas", name: "Jonas Becker" })).needsYou.find((x) => x.caseId === c.id)!;
  expect(card.needsYou).toMatchObject({ reason: "unassigned", headline: "No hot water, Unit u1", });
  expect(card.needsYou!.body).toMatch(new RegExp(`^“${check.title}” still needs someone: nobody has taken it yet\\. Unit u1 (has|is) `));
});

it("2. puts under mine what needs the viewer on the whole board, and nothing that needs nobody", async () => {
  const { s, settle, c, fix, cb } = await hotWater();
  // A case that needs nobody and that Jonas is not in: Tom accepted it, the guest is answered.
  const quiet = await s.cases.openTeam({ playbookId: "other", summary: "Squeaky door", unitId: "u2", wholeBuilding: false }, lena);
  const door = await s.tickets.create({ caseId: quiet.id, title: "Oil the door", description: "", team: "property_management", scope: { kind: "unit", unitId: "u2" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  await s.tickets.assign(door.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(door.id, { to: "acknowledged" }, tom);
  await settle();
  void fix;
  const asJonas = { staffId: "jonas", name: "Jonas Becker" };
  const all = await cb.board({ scope: "all" }, asJonas);
  const mine = (await cb.board({ scope: "mine" }, asJonas));
  const ids = (b: typeof all) => [...b.needsYou, ...b.onTrack].map((x) => x.caseId);
  expect(all.needsYou.map((x) => x.caseId)).toContain(c.id);
  for (const id of all.needsYou.map((x) => x.caseId)) expect(ids(mine)).toContain(id);
  expect(ids(all)).toContain(quiet.id);
  expect(ids(mine)).not.toContain(quiet.id);
  // A call with no identity has no "mine".
  expect(ids(await cb.board({ scope: "mine" }, { staffId: null, name: null }))).toEqual([]);
});

it("3. assigned is not accepted: the row says so", async () => {
  const { s, settle, c, fix, cb } = await hotWater();
  await new ConversationsController(s.conversations, s.workflow).post((await s.cases.get(c.id)).conversationId, { text: "Hi Anna, I'm Lena.", audience: "everyone" }, lena);
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, jonas);
  await settle();
  const row = [...(await cb.board({ scope: "all" }, { staffId: "jonas", name: "Jonas Becker" })).needsYou, ...(await cb.board({ scope: "all" }, { staffId: "jonas", name: "Jonas Becker" })).onTrack].find((x) => x.caseId === c.id)!;
  expect(row.line).toBe("Tom has it and has not accepted yet.");
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  const after = (await cb.detail(c.id, { staffId: "jonas", name: "Jonas Becker" })).card.line;
  expect(after).toBe("Tom accepted it. Anna Test knows.");
});

it("4. writes the system's room lines as Fixie, by the job's title; what Fixie suggested stays off the colleague's name", async () => {
  const { s, settle, conv, c, fix } = await hotWater();
  const suggestions = new SuggestionsService(orm.em, s.bus, s.tickets, s.relocation);
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "in_progress" }, tom);
  await settle();
  const sug = await suggestions.propose(c.id, { kind: "status", ticketKey: fix.key, to: "done" }, "Tom wrote it works.", { type: "agent", agentId: "dispatcher" });
  const before = (await s.conversations.messages(conv.id, { includeInternal: true })).length;
  await suggestions.resolve(sug!.id, { decision: "accept" }, lena);
  await settle();
  const added = (await s.conversations.messages(conv.id, { includeInternal: true })).slice(before).filter((m) => m.internal);
  expect(added.map((m) => [m.role, m.internal, m.author?.name, m.text])).toEqual([["agent", true, "Fixie", `Lena Meyer marked “${fix.title}” done.`]]);
  const all = (await s.conversations.messages(conv.id, { includeInternal: true })).map((m) => m.text).join("\n");
  expect(all).not.toMatch(/dispatcher|copilot|SF-\d+/);
});

it("5. briefs the copilot's model with the last message, the answers given, who has the work and whether they accepted", async () => {
  const { s, settle, conv, fix } = await hotWater();
  const q0 = getPlaybook("no_hot_water")!.intake[0]!.question;
  await s.conversations.post(conv.id, { role: "agent", text: q0, audience: "everyone" }, concierge);
  await s.conversations.post(conv.id, { role: "guest", text: "Cold at every tap. Is someone coming today? We have small kids here.", audience: "everyone" }, { type: "guest" });
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, jonas);
  await settle();
  const { model, prompts } = scriptedModel([{ text: JSON.stringify({ suggestedReply: "Hi Anna.", watchOuts: [] }) }]);
  const copilot = new CopilotService(new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations)), s.workflow, new AgentsService(s.cases, s.tickets, s.workflow, model), s.relocation);
  await copilot.suggest(conv.id, { reader: { name: "Lena Meyer" } });
  const brief = JSON.stringify(prompts.at(-1));
  expect(brief).toContain("The guest's last message: “Cold at every tap. Is someone coming today? We have small kids here.”");
  expect(brief).toContain(`“${q0}” → answered: “Cold at every tap.`);
  // The part the reply may use names roles, never a team; the time carries its day.
  const facts = brief.slice(brief.indexOf("Facts of the case"), brief.indexOf("Playbook-based draft"));
  expect(facts).toContain("a technician: someone has it, not accepted yet, no time set");
  expect(facts).not.toContain("Tom"); // the guest hears a role, never a first name
  expect(facts).not.toMatch(/Maintenance|Guest Communication|SF-\d+/);
  expect(brief).toContain("Answer the guest's last message first");
  expect(brief).toContain("Never ask what the guest already answered");
  // The rules draft says it as not settled.
  expect(brief).toContain("Hi Anna, I'm Lena. We have given it to a technician; I'll tell you here when they are on their way.");
});

it("5. promises no visit for work done in the chat", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "The Wi-Fi is down.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi down" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  const check = (await s.tickets.list({ caseId: c.id })).find((t) => t.team === "guest_communication")!;
  await orm.em.fork().nativeUpdate("Ticket", { id: check.id }, { guestFacing: true });
  const copilot = new CopilotService(new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations)), s.workflow, new AgentsService(s.cases, s.tickets, s.workflow), s.relocation);
  const draft = (await copilot.suggest(conv.id, { rulesOnly: true, reader: { name: "Lena Meyer" } })).suggestedReply;
  expect(draft).toBe("Hi Anna, I'm Lena. I'm looking into this now and will write again here shortly.");
  expect(draft).not.toMatch(/send someone/);
});

it("6. knows which intake questions were asked and answered, and asks the next one only", () => {
  const p = getPlaybook("no_hot_water")!;
  const q0 = p.intake[0]!.question;
  const said = [
    { role: "guest", text: "No hot water." },
    { role: "agent", text: `Sorry about that. ${q0}` },
    { role: "guest", text: "Cold at every tap." },
  ];
  expect(intakeState(p, said)[0]).toMatchObject({ asked: true, answer: "Cold at every tap." });
  expect(nextIntakeQuestion(p, said)).not.toBe(q0);
  expect(nextIntakeQuestion(p, [{ role: "guest", text: "No hot water." }])).toBe(p.intake.find((q) => q.required)?.question ?? q0);
});

it("6. tells the model concierge the answers the guest already gave", async () => {
  const s = services(orm);
  const { model, prompts } = scriptedModel([{ text: "Thanks, I see." }]);
  const chat = new ChatService(new AgentsService(s.cases, s.tickets, s.workflow, model), s.conversations);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water.", audience: "everyone" }, { type: "guest" });
  await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  const q0 = getPlaybook("no_hot_water")!.intake[0]!.question;
  await s.conversations.post(conv.id, { role: "agent", text: q0, audience: "everyone" }, concierge);
  const stream = chat.turn(conv.id, "Cold at every tap.");
  const reader = stream.getReader();
  for (;;) if ((await reader.read()).done) break;
  const note = JSON.stringify(prompts.at(-1));
  expect(note).toContain("intakeSoFar");
  expect(note).toContain("Cold at every tap.");
});

it("7. lists an apartment's repair work only", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: true }, concierge);
  const d = await new ApartmentsService(orm.em, new JobViewService(orm.em, s.conversations), new CaseViewService(orm.em, noDocuments)).detail("U1");
  expect(d.tickets.length).toBeGreaterThan(0);
  expect(d.tickets.every((t) => t.team !== "guest_communication")).toBe(true);
  expect(d.tickets.some((t) => /asked for a person/.test(t.title))).toBe(false);
});

it("8. cuts the board to one team by its id, not by its kind", async () => {
  const { s, settle, c, cb } = await hotWater();
  const lift = await s.cases.openTeam({ playbookId: "other", summary: "Staircase", unitId: "u1", wholeBuilding: true }, lena);
  await s.tickets.create({ caseId: lift.id, title: "Clean the staircase", description: "", team: "cleaning", scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, priority: "p2", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  await settle();
  const asLena = { staffId: "lena", name: "Lena Meyer" };
  const ids = (b: { needsYou: { caseId: string }[]; onTrack: { caseId: string }[]; closedToday: { caseId: string }[] }) => [...b.needsYou, ...b.onTrack, ...b.closedToday].map((x) => x.caseId).sort();
  const building = await cb.board({ scope: "mine", teamId: "t_b" }, asLena);
  const maintenance = await cb.board({ scope: "mine", teamId: "t_m" }, asLena);
  expect(building.team).toEqual({ id: "t_b", name: "Cleaning Berlin" });
  expect(maintenance.team).toEqual({ id: "t_m", name: "Maintenance Berlin" });
  expect(ids(building)).toEqual([lift.id]);
  expect(ids(maintenance)).toEqual([c.id]);
  expect(building.chatting).toEqual([]);
  // The viewer stays who they are, with their own team as the console sends it: each case's need
  // under teamId is the one on her own board (the untaken boiler and lift are not hers to assign).
  const lenaQ = { team: "guest_communication" as const };
  const own = await cb.board({ scope: "all", ...lenaQ }, asLena);
  const needOf = (b: typeof own, id: string) => [...b.needsYou, ...b.onTrack, ...b.closedToday].find((x) => x.caseId === id)?.needsYou ?? null;
  for (const [teamId, id] of [["t_b", lift.id], ["t_m", c.id]] as const) {
    const cut = await cb.board({ scope: "all", ...lenaQ, teamId }, asLena);
    expect(needOf(cut, id), teamId).toEqual(needOf(own, id));
  }
  expect(needOf(own, c.id)?.reason).not.toBe("unassigned");
  // An unknown team: an empty board, not everything.
  const none = await cb.board({ scope: "all", teamId: "t_nope" }, asLena);
  expect(none.team).toBeNull();
  expect(ids(none)).toEqual([]);
  // Without teamId the answer has no team.
  expect("team" in own).toBe(false);
});

it("8b. a guest communication team's board has the guest its people answer", async () => {
  const { s, settle, c, cb } = await hotWater();
  // Before a person answers, no ticket of the case is the team's and the guest is not waiting.
  const before = await cb.board({ scope: "all", teamId: "t_c" }, { staffId: "jonas", name: "Jonas Becker" });
  expect([...before.needsYou, ...before.onTrack].map((x) => x.caseId)).not.toContain(c.id);
  await new ConversationsController(s.conversations, s.workflow).post((await s.cases.get(c.id)).conversationId, { text: "Hi Anna, I'm Lena.", audience: "everyone" }, lena);
  await settle();
  const b = await cb.board({ scope: "all", teamId: "t_c" }, { staffId: "jonas", name: "Jonas Becker" });
  expect([...b.needsYou, ...b.onTrack].map((x) => x.caseId)).toContain(c.id);
});

it("9. says closed as a fact, the same for every viewer", async () => {
  const { s, settle, c, fix, cb } = await hotWater();
  const asLena = { staffId: "lena", name: "Lena Meyer" };
  expect((await cb.detail(c.id, asLena)).closed).toBe(false);
  await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
  for (const t of await s.tickets.list({ caseId: c.id })) if (!["done", "cancelled"].includes(t.status)) await s.tickets.changeStatus(t.id, { to: "cancelled" }, lena);
  await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, concierge);
  await settle();
  for (const v of [asLena, { staffId: "jonas", name: "Jonas Becker" }]) expect((await cb.detail(c.id, v)).closed).toBe(true);
});

it("1/8. a team's board has only the cases where its own work is open; a row with nothing open opens an empty board", async () => {
  const { s, settle, c, fix, cb } = await hotWater();
  await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
  for (const t of await s.tickets.list({ caseId: c.id })) if (!["done", "cancelled"].includes(t.status)) await s.tickets.changeStatus(t.id, { to: "cancelled" }, lena);
  await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, concierge);
  await settle();
  const b = await cb.board({ scope: "all", teamId: "t_m" }, { staffId: "lena", name: "Lena Meyer" });
  expect([...b.needsYou, ...b.onTrack].map((x) => x.caseId)).not.toContain(c.id);
});

it("8. a team the viewer's manager does not work with has no name and an empty board", async () => {
  const em = orm.em.fork();
  await createTeam(em, { manager: "m_partner", id: "t_pm", kind: "property_management", name: "Partner Maintenance", city: "Berlin" });
  await em.flush();
  const { cb } = await hotWater();
  const b = await cb.board({ scope: "all", teamId: "t_pm", manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f" }, { staffId: "lena", name: "Lena Meyer" });
  expect(b.team).toBeNull();
  expect(b.needsYou.length + b.onTrack.length).toBe(0);
  expect((await cb.board({ scope: "all", teamId: "t_m", manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f" }, { staffId: "lena", name: "Lena Meyer" })).team).toEqual({ id: "t_m", name: "Maintenance Berlin" });
});

it("3. counts only this case's questions, and says once that the team has what it needs", async () => {
  const p = getPlaybook("no_hot_water")!;
  const said = [
    { role: "agent", text: p.intake[0]!.question, createdAt: "2026-11-25T10:00:00.000Z" },
    { role: "guest", text: "Since yesterday.", createdAt: "2026-11-25T10:01:00.000Z" },
  ];
  expect(intakeState(p, said)[0]!.asked).toBe(true);
  // An earlier case of the same kind in the same chat does not count.
  expect(intakeState(p, said, "2026-11-26T09:00:00.000Z")[0]).toMatchObject({ asked: false, answer: null });
  expect(nextIntakeQuestion(p, said, "2026-11-26T09:00:00.000Z")).toBe(nextIntakeQuestion(p, []));
});

it("3. tells the model concierge which listed questions were answered", async () => {
  const s = services(orm);
  const { model, prompts } = scriptedModel([{ text: "Thanks." }]);
  const chat = new ChatService(new AgentsService(s.cases, s.tickets, s.workflow, model), s.conversations);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water.", audience: "everyone" }, { type: "guest" });
  await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  const p = getPlaybook("no_hot_water")!;
  await s.conversations.post(conv.id, { role: "agent", text: p.intake[0]!.question, audience: "everyone" }, concierge);
  const reader = chat.turn(conv.id, "Hmm.").getReader();
  for (;;) if ((await reader.read()).done) break;
  const note = JSON.stringify(prompts.at(-1));
  expect(note).toContain('\\"answered\\":true');
  expect(note).toContain("Never ask a question listed in intakeSoFar a second time");
});

it("4. lists jobs the guest does not see apart, never to be mentioned", async () => {
  const { s, settle, conv, c } = await hotWater();
  await s.tickets.create({ caseId: c.id, title: "Check the gas meter", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  await settle();
  const { copilotFacts } = await import("../src/copilot/copilot.service.js");
  const detail = await new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations)).of(conv.id);
  const facts = copilotFacts(detail, "Berlin");
  const [usable, internal] = facts.split("Internal, never mention to the guest:");
  expect(usable).not.toContain("Check the gas meter");
  expect(internal).toContain("“Check the gas meter” (Maintenance Berlin): nobody has it yet, no time set");
});

it("5. promises no visit for guest-communication work, whoever has it", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "The Wi-Fi is down.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi down" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  const check = (await s.tickets.list({ caseId: c.id })).find((t) => t.team === "guest_communication")!;
  await orm.em.fork().nativeUpdate("Ticket", { id: check.id }, { guestFacing: true });
  await s.tickets.assign(check.id, { assignee: "Mia Schulz" }, lena);
  const copilot = new CopilotService(new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations)), s.workflow, new AgentsService(s.cases, s.tickets, s.workflow), s.relocation);
  const todo = (await copilot.suggest(conv.id, { rulesOnly: true, reader: { name: "Lena Meyer" } })).suggestedReply;
  expect(todo).toBe("Hi Anna, I'm Lena. A colleague from our team is looking into this and will write here shortly.");
  await s.tickets.changeStatus(check.id, { to: "acknowledged" }, lena);
  const accepted = (await copilot.suggest(conv.id, { rulesOnly: true, reader: { name: "Lena Meyer" } })).suggestedReply;
  expect(accepted).not.toMatch(/on the way|on their way|send someone/);
});

it("6. says a job the system put on hold is on hold, not that the team blocked it", async () => {
  const { s, settle, conv, fix } = await hotWater();
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "in_progress" }, tom);
  await settle();
  const before = (await s.conversations.messages(conv.id, { includeInternal: true })).length;
  // The estimate comes in without a person (the system asks the owner and blocks the job).
  await s.owners.estimate(fix.id, { amountEur: 640 }, { type: "system" });
  await settle();
  const lines = (await s.conversations.messages(conv.id, { includeInternal: true })).slice(before).filter((m) => m.internal).map((m) => m.text);
  expect(lines).toContain(`“${fix.title}” is on hold.`);
  expect(lines.join("\n")).not.toMatch(/Maintenance Berlin marked/);
});

it("6. names the person who blocked a job", async () => {
  const { s, settle, conv, fix } = await hotWater();
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "in_progress" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Needs a part" }, tom);
  await settle();
  const lines = (await s.conversations.messages(conv.id, { includeInternal: true })).filter((m) => m.internal).map((m) => m.text);
  // One line with the reason, not a second "On …: Needs a part".
  expect(lines).toContain(`Tom Weber marked “${fix.title}” blocked: Needs a part.`);
  expect(lines.some((l) => l.startsWith("On “"))).toBe(false);
});

it("3. the rules concierge, with nothing left to ask, says once that the team has it", async () => {
  const { scriptedTurn } = await import("@stayfix/agents");
  const p = getPlaybook("noise_at_night")!;
  const openedAt = "2026-11-26T09:00:00.000Z";
  const asked = p.intake.flatMap((q, i) => [
    { role: "agent", text: q.question, createdAt: `2026-11-26T09:0${i + 1}:00.000Z` },
    { role: "guest", text: "Yes.", createdAt: `2026-11-26T09:0${i + 1}:30.000Z` },
  ]);
  const active = { caseId: "c", playbookId: "noise_at_night", status: "self_serve" as const, stage: "working" as const, guestStatus: "A colleague is looking into it.", eta: null, openedAt };
  const deps = {
    stayContext: async () => ({ reservation: { guestName: "Anna Test" }, unit: { code: "U1", name: "U1", appliances: [] }, activeCase: active }),
    reportProgress: async () => ({ escalated: false, guestMessage: null, case: active }),
  } as unknown as Parameters<typeof scriptedTurn>[0];
  const first = await scriptedTurn(deps, { conversationId: "x", reservationId: "r" }, "Hmm.", asked);
  expect(first.reply).toBe("Thank you, that's everything we need. A colleague is looking into it.");
  const again = await scriptedTurn(deps, { conversationId: "x", reservationId: "r" }, "Hmm.", [...asked, { role: "agent", text: first.reply, createdAt: "2026-11-26T09:30:00.000Z" }]);
  expect(again.reply).toBe("A colleague is looking into it.");
});

it("8. leaves Fixie's room lines out of the dispatcher's brief", async () => {
  const { s, settle, c, fix } = await hotWater();
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "in_progress" }, tom);
  await settle();
  const { DispatcherAgentService } = await import("../src/dispatcher/dispatcher-agent.service.js");
  const runner = new DispatcherAgentService(
    orm.em,
    new AgentsService(s.cases, s.tickets, s.workflow),
    s.cases,
    s.conversations,
    s.tickets,
    s.workflow,
    new SuggestionsService(orm.em, s.bus, s.tickets, s.relocation),
    s.relocation,
    new ApartmentsService(orm.em, new JobViewService(orm.em, s.conversations), new CaseViewService(orm.em, noDocuments)),
  );
  const team = await s.cases.openTeam({ playbookId: "other", summary: "Squeak", unitId: "u2", wholeBuilding: false }, lena);
  const t = await s.tickets.create({ caseId: team.id, title: "Oil the door", description: "", team: "property_management", scope: { kind: "unit", unitId: "u2" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  await s.tickets.assign(t.id, { assignee: "Tom Weber" }, tom);
  await settle();
  void c;
  const room = (await s.conversations.messages((await s.cases.get(team.id)).conversationId, { includeInternal: true })).map((m) => m.text);
  expect(room.some((x) => /joined the room/.test(x))).toBe(true);
  const brief = await runner.brief(team.id);
  expect(brief).not.toMatch(/joined the room/);
});
