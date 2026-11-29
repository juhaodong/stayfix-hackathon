/**
 * The guest's yes or no to "is it fixed?" counts whoever is answering, by rule, on the job
 * the question was about; rule lines say facts only while a colleague answers; a hold says why; a
 * changed time says it changed; the copilot reads what holds now for the job and its draft is true.
 * The guest's taps go through `ChatService.turn` (so `trustedChip` decides whether a chip counts).
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { factsOnly, genericGuestComms } from "@stayfix/playbook";
import type { UIMessageChunk } from "ai";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { ChatService } from "../src/chat/chat.service.js";
import { CopilotService, guarded, notFixedDraft } from "../src/copilot/copilot.service.js";
import { clockTime } from "../src/domain/time.js";
import { EventSchema, MessageSchema, ReservationSchema, TeamSchema, UnitSchema } from "../src/entities/index.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService } from "../src/read/case-view/service.js";
import { RoomFactsService, type JobHistory } from "../src/read/room-facts.service.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { offeredChips } from "../src/stream/guest-chips.js";
import { StreamService } from "../src/stream/stream.service.js";
import { GuestDelivery } from "../src/translate/guest-delivery.js";
import { plausible } from "../src/translate/translation.service.js";
import { createTeam, createTestOrm, resetDb, services, equipmentOf, legacyReservation } from "./db.js";
import { scriptedModel } from "./mock-model.js";
import { dayWord } from "./day-word.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const JONAS = { staffId: "jonas", name: "Jonas Becker" };
const LENA = { staffId: "lena", name: "Lena Meyer" };
const TZ = "Europe/Berlin";
const at = (d: Date) => clockTime(d, TZ);
type UIMessageChunkLike = { type: string };
const QUESTION = "The technician marked the boiler as fixed. Is the water hot now?";
const BACK = "It is back with the technician who worked on it. I'll tell you here when they are on the way.";
const BACK_FACTS = "It is back with the technician who worked on it.";
const SORRY = "I'm sorry it's still not right.";
const NOTED = "We noted your answer already. Write here if anything has changed.";
const WHILE_OPEN = "Thanks. I've passed that on to the team.";
const AFTER_CLOSED = "This is closed. Write here what is still not right.";

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
beforeEach(async () => {
  await resetDb(orm);
  await seed();
});
async function seed() {
  const em = orm.em.fork();
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", people: [{ id: "jonas", name: "Jonas Becker" }, { id: "tom", name: "Tom Weber" }], leadId: "jonas" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_l", kind: "property_management", name: "Local Ops Berlin", city: "Berlin", people: [] });
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Junkers Cerapur", selfHelpSteps: ["Press reset."] }]);
  await em.flush();
}
const fresh = async () => {
  await resetDb(orm);
  await seed();
};

async function drain(stream: ReadableStream<UIMessageChunk>): Promise<UIMessageChunkLike[]> {
  const out: UIMessageChunkLike[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out;
    out.push(value as UIMessageChunkLike);
  }
}

/** A guest with a case of `playbookId`, escalated by the concierge; a chat that goes through `turn`. */
async function room(opts: { playbookId?: string; text?: string; model?: ReturnType<typeof scriptedModel>["model"] } = {}) {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: opts.text ?? "No hot water at all", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: opts.playbookId ?? "no_hot_water", summary: opts.text ?? "No hot water" }, concierge);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false, note: "Reported." }, concierge);
  await settle();
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, opts.model);
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations, GuestDelivery.none(orm.em, s.conversations));
  const chat = new ChatService(agents, s.conversations, streams, s.workflow);
  const visible = async () => (await s.conversations.messages(conv.id, { includeInternal: false })).filter((m) => m.role !== "guest");
  const view = () => s.workflow.guestCaseView(c.id);
  const inbox = new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations));
  const copilot = new CopilotService(inbox, s.workflow, agents, s.relocation);
  const cb = new CaseViewService(orm.em);
  const tap = async (text: string, chip: string) => {
    const chunks = await drain(chat.turn(conv.id, text, [], chip));
    await settle();
    return chunks;
  };
  const takeOver = async () => {
    await s.workflow.answerGuest(conv.id, { mode: "human", assigneeId: "lena" }, lena);
    await settle();
  };
  /** Accepted with a time, then marked done: the normal path, with a time before "done". */
  const finish = async (id: string, who: Actor = tom) => {
    await s.tickets.assign(id, { assignee: who.type === "staff" ? who.name : "Lena Meyer" }, who);
    await s.tickets.changeStatus(id, { to: "acknowledged" }, who);
    await settle();
    await s.tickets.setEta(id, { eta: new Date(Date.now() + 40 * 60_000).toISOString() }, who);
    await settle();
    await s.tickets.changeStatus(id, { to: "done" }, who);
    await settle();
  };
  /** Three minutes and more later: is the guest counted as waiting anywhere (board SQL, the board's row, the room facts)? */
  const waitsLater = async () => {
    await orm.em.fork().nativeUpdate(MessageSchema, { conversation: conv.id }, { createdAt: new Date(Date.now() - 10 * 60_000) });
    const sql = (await cb.waitingGuests()).some((w) => w.conversationId === conv.id);
    const facts = (await inbox.of(conv.id)).view;
    return { sql, unansweredSince: facts.waitingSince ?? null, lane: facts.lane };
  };
  const notFixedReopens = async (ticketId: string) =>
    (await orm.em.fork().find(EventSchema, { ticketId, type: "ticket.status_changed" })).filter((e) => e.payload.type === "ticket.status_changed" && e.payload.cause === "guest_not_fixed").length;
  return { s, c, conv, tickets, settle, chat, streams, visible, view, copilot, cb, tap, takeOver, finish, notFixedReopens, waitsLater, fix: tickets.find((t) => t.guestFacing) };
}

describe("the guest's answer counts by rule, on the job the question was about", () => {
  it("a colleague answers: the question is asked, its chips stay after the colleague writes, and the tapped 'No' reopens the job", async () => {
    const r = await room();
    await r.takeOver();
    await r.finish(r.fix!.id);
    expect((await r.visible()).at(-1)).toMatchObject({ role: "agent", text: QUESTION });
    await r.s.conversations.post(r.conv.id, { role: "staff", text: "Hi Anna, could you check?", audience: "everyone" }, lena);
    expect(await r.streams.chipsOffered(r.conv.id)).toEqual(["confirm_yes", "confirm_no"]);

    const chunks = await r.tap("No, still not working", "confirm_no");
    // Applied by rule: no concierge turn, no "A colleague is with you now" hand-off note.
    expect(chunks.some((x) => x.type === "data-handoff")).toBe(false);
    expect((await r.s.tickets.get(r.fix!.id)).status).toBe("todo");
    expect(await r.notFixedReopens(r.fix!.id)).toBe(1);
    const v = await r.view();
    expect(v).toMatchObject({ stage: "visit", progress: "waiting", guestStatus: BACK_FACTS });
    expect(await r.streams.chipsOffered(r.conv.id)).not.toContain("confirm_no");
    // One bubble, the facts, and never a sentence about the old time.
    const after = (await r.visible()).slice(-1);
    expect(after[0]).toMatchObject({ kind: "update", text: BACK_FACTS });
    expect((await r.visible()).some((m) => /no longer holds/.test(m.text))).toBe(false);
    // The board and the Fix tab say it; nothing offers to close the case.
    const row = (await r.cb.board({ scope: "all" }, JONAS)).needsYou.find((x) => x.caseId === r.c.id);
    expect(row).toMatchObject({ needsYou: { reason: "not_fixed" } });
    expect(row!.line).toMatch(/^Anna says it is not fixed\. Tom marked it done at \d\d:\d\d\.$/);
    const d = await r.cb.detail(r.c.id, LENA, { team: "guest_communication" });
    expect(d.fix.callouts.find((x) => x.kind === "not_fixed")).toBeTruthy();
    expect(JSON.stringify(d)).not.toMatch(/Close the case once/);
  });

  it("Fixie answers: the tapped 'No' counts by rule too; the model is never asked, so it cannot lose it", async () => {
    const mock = scriptedModel([{ text: "I'm sure it works now!" }]);
    const r = await room({ model: mock.model });
    await r.finish(r.fix!.id);
    await r.tap("No, still not working", "confirm_no");
    expect(mock.prompts).toHaveLength(0);
    expect((await r.s.tickets.get(r.fix!.id)).status).toBe("todo");
    expect((await r.visible()).at(-1)).toMatchObject({ kind: "update", text: `${SORRY} ${BACK}` });
    expect((await r.view()).guestStatus).toBe(BACK);
    // The reply answers the tap: three minutes later nobody says the guest waits.
    await orm.em.fork().nativeUpdate(MessageSchema, { conversation: r.conv.id }, { createdAt: new Date(Date.now() - 10 * 60_000) });
    expect((await r.cb.waitingGuests()).some((w) => w.conversationId === r.conv.id)).toBe(false);
    const row = (await r.cb.board({ scope: "all", team: "guest_communication" }, LENA)).needsYou.find((x) => x.caseId === r.c.id);
    expect(row?.needsYou?.reason).not.toBe("guest_waiting");
  });

  it("'No' then 'Yes': the second answer counts once the job is done again; a 'Yes' while no question is open is refused", async () => {
    const r = await room();
    await r.takeOver();
    await r.finish(r.fix!.id);
    await r.tap("No, still not working", "confirm_no");
    // The chip is no longer offered: never applied, stored as words, and answered in one short line
    // (the job is open again: passed on to the team).
    await r.tap("Yes, it works", "confirm_yes");
    expect((await r.s.cases.get(r.c.id)).status).not.toBe("resolved");
    const yes = (await r.s.conversations.messages(r.conv.id, { includeInternal: false })).filter((m) => m.role === "guest").at(-1)!;
    expect(yes.chip ?? null).toBeNull();
    expect((await r.visible()).at(-1)).toMatchObject({ kind: "update", text: WHILE_OPEN, answersMessageId: yes.id });
    await r.s.tickets.changeStatus(r.fix!.id, { to: "acknowledged" }, tom);
    await r.s.tickets.changeStatus(r.fix!.id, { to: "done" }, tom);
    await r.settle();
    await r.tap("Yes, it works", "confirm_yes");
    expect((await r.s.cases.get(r.c.id)).status).toBe("resolved");
    // Resolved: the room goes back to Fixie.
    expect((await r.visible()).slice(-2)).toMatchObject([
      { kind: "update", text: genericGuestComms.resolvedConfirmed },
      { role: "system", text: "Fixie is back to help." },
    ]);
  });

  it("a double tap reopens once", async () => {
    const r = await room();
    await r.takeOver();
    await r.finish(r.fix!.id);
    await Promise.all([r.tap("No, still not working", "confirm_no"), r.tap("No, still not working", "confirm_no")]);
    expect(await r.notFixedReopens(r.fix!.id)).toBe(1);
    expect((await r.visible()).filter((m) => m.text === BACK_FACTS)).toHaveLength(1);
    // The second tap is answered too ("We noted …"): three minutes later nobody counts Anna as waiting.
    expect((await r.visible()).filter((m) => m.text === NOTED)).toHaveLength(1);
    expect(await r.waitsLater()).toMatchObject({ sql: false, unansweredSince: null });
  });

  it("a job a person added (no playbook step), in the 'other' playbook: 'No' reopens that job, not the finished review", async () => {
    const r = await room({ playbookId: "other", text: "The oven does not heat" });
    const review = r.tickets.find((t) => t.playbookStep === "human_review")!;
    const oven = await r.s.tickets.create({ caseId: r.c.id, title: "Oven not heating", description: "The oven stays cold.", priority: "p2", team: "property_management", scope: { kind: "unit", unitId: "u1" }, guestFacing: true }, lena);
    // Adding real work closes the review (the catch-all's rule); finished either way.
    if ((await r.s.tickets.get(review.id)).status !== "done") await r.finish(review.id, lena);
    expect((await r.s.tickets.get(review.id)).status).toBe("done");
    await r.finish(oven.id);
    expect((await r.view()).stage).toBe("confirm");
    await r.tap("No, still not working", "confirm_no");
    expect((await r.s.tickets.get(oven.id)).status).toBe("todo");
    expect((await r.s.tickets.get(review.id)).status).toBe("done");
    expect(await r.notFixedReopens(review.id)).toBe(0);
    expect((await r.view()).stage).toBe("visit");
    const d = await r.cb.detail(r.c.id, JONAS, {});
    expect(d.fix.callouts.find((x) => x.kind === "not_fixed")).toMatchObject({ ticketId: oven.id });
  });

  it("a follow-up job (the lift's luggage help, opened by its `when`): 'No' reopens it, not the lift company's job", async () => {
    const r = await room({ playbookId: "lift_out_of_order", text: "The lift is broken and I have heavy luggage" });
    await r.s.workflow.dispatch(r.c.id, { type: "agent", agentId: "dispatcher" });
    await r.settle();
    const all = await r.s.tickets.list({ caseId: r.c.id });
    const luggage = all.find((t) => t.playbookStep === "luggage_help")!;
    const vendor = all.find((t) => t.playbookStep === "lift_vendor")!;
    expect(luggage).toBeTruthy();
    await r.finish(vendor.id);
    await r.finish(luggage.id, { type: "staff", staffId: "kai", name: "Kai Braun" });
    await r.tap("No, still not working", "confirm_no");
    expect((await r.s.tickets.get(luggage.id)).status).toBe("todo");
    expect((await r.s.tickets.get(vendor.id)).status).toBe("done");
    expect((await r.view()).guestStatus).toBe("It is back with the technician who worked on it. I'll tell you here when they are on the way.");
  });

  it("work done in the chat (Wi-Fi's check): 'It is back with the colleague who looked at it.'", async () => {
    const r = await room({ playbookId: "wifi_down", text: "The wifi is down" });
    const check = (await r.s.tickets.list({ caseId: r.c.id })).find((t) => t.guestFacing)!;
    expect(check.team).toBe("guest_communication");
    await r.finish(check.id, lena);
    await r.tap("No, still not working", "confirm_no");
    expect((await r.view()).guestStatus).toBe("It is back with the colleague who looked at it. They will answer you here.");
  });
});

describe("what the guest typed after the question (the colleague decides)", () => {
  it("the Fix tab's top quotes it with 'It is not fixed' / 'It is fixed'; 'It is not fixed' reopens with the quote", async () => {
    const r = await room();
    await r.takeOver();
    await r.finish(r.fix!.id);
    await r.chat.turn(r.conv.id, "still not working").pipeTo(new WritableStream());
    await r.settle();
    const d = await r.cb.detail(r.c.id, LENA, { team: "guest_communication" });
    expect(d.fix.callouts[0]).toMatchObject({ kind: "guest_answered", title: "Anna wrote: “still not working”" });
    expect((d.fix.callouts[0] as { body: string }).body).toMatch(/^After Fixie asked at \d\d:\d\d whether the water is hot\. What it means is your call\.$/);
    expect(await r.s.workflow.answerFromWords(r.c.id, "no", lena)).toBe("reopened");
    // A second click (or the guest's chip racing it) finds the question closed: nothing, nothing said.
    const before = (await r.visible()).length;
    expect(await r.s.workflow.answerFromWords(r.c.id, "yes", lena)).toBeNull();
    expect((await r.visible()).length).toBe(before);
    expect((await r.s.tickets.get(r.fix!.id)).status).toBe("todo");
    const notes = (await r.s.conversations.messages(r.conv.id, { includeInternal: true })).filter((m) => m.internal);
    expect(notes.some((m) => m.text === "Anna says it is not fixed. Anna wrote: “still not working”.")).toBe(true);
    expect((await r.cb.detail(r.c.id, LENA, { team: "guest_communication" })).fix.callouts.some((x) => x.kind === "guest_answered")).toBe(false);
  });

  it("'It is fixed' closes the case; refused while the guest has not written since the question", async () => {
    const r = await room();
    await r.takeOver();
    await r.finish(r.fix!.id);
    expect(await r.s.workflow.answerFromWords(r.c.id, "yes", lena)).toBeNull();
    await r.chat.turn(r.conv.id, "yes all good now").pipeTo(new WritableStream());
    await r.settle();
    expect(await r.s.workflow.answerFromWords(r.c.id, "yes", lena)).toBe("confirmed");
    expect((await r.s.cases.get(r.c.id)).status).toBe("resolved");
  });
});

describe("a rule's question does not answer the guest", () => {
  it("Anna asked Lena; the job is marked done and Fixie asks 'is it fixed?': the board still says nobody answered Anna", async () => {
    const r = await room();
    await r.takeOver();
    const hi = await r.s.conversations.post(r.conv.id, { role: "staff", text: "Hi Anna, I'm on it.", audience: "everyone" }, lena);
    const asked = await r.s.conversations.post(r.conv.id, { role: "guest", text: "And the refund, yes or no?", audience: "everyone" }, { type: "guest" });
    await orm.em.fork().nativeUpdate(MessageSchema, { id: hi.id }, { createdAt: new Date(Date.now() - 10 * 60_000) });
    await orm.em.fork().nativeUpdate(MessageSchema, { id: asked.id }, { createdAt: new Date(Date.now() - 5 * 60_000) });
    await r.finish(r.fix!.id);
    expect((await r.visible()).at(-1)).toMatchObject({ text: QUESTION });
    const lenaBoard = await r.cb.board({ scope: "all", team: "guest_communication" }, LENA);
    expect(lenaBoard.needsYou.find((x) => x.caseId === r.c.id)).toMatchObject({ needsYou: { reason: "guest_waiting" } });
    expect((await r.cb.waitingGuests()).some((w) => w.conversationId === r.conv.id)).toBe(true);
  });
});

describe("the copilot reads what holds now for the job", () => {
  it("after 'not fixed' then a second acceptance with a time: the facts say accepted, the time stands; a draft saying there is no time is replaced by the rules' draft", async () => {
    const mock = scriptedModel([
      { text: JSON.stringify({ suggestedReply: "Sorry Anna, nobody has it yet.", watchOuts: [] }) },
      { text: JSON.stringify({ suggestedReply: "Sorry Anna, I can't give you a time yet.", watchOuts: [] }) },
    ]);
    const r = await room({ model: mock.model });
    await r.takeOver();
    await r.finish(r.fix!.id);
    await r.tap("No, still not working", "confirm_no");
    // Reopened, back with Tom, not accepted: "nobody has it yet" is not contradicted (kept).
    const first = await r.copilot.suggest(r.conv.id, { refresh: true });
    expect(first).toMatchObject({ source: "model", suggestedReply: "Sorry Anna, nobody has it yet." });
    expect(JSON.stringify(mock.prompts.at(-1))).toContain("nobody has asked the person who did it to look again yet");
    // Tom accepts again and gives 12:10.
    await r.s.tickets.changeStatus(r.fix!.id, { to: "acknowledged" }, tom);
    const eta = new Date(Date.now() + 45 * 60_000);
    await r.s.tickets.setEta(r.fix!.id, { eta: eta.toISOString() }, tom);
    await r.settle();
    const second = await r.copilot.suggest(r.conv.id, { refresh: true });
    const facts = JSON.stringify(mock.prompts.at(-1));
    expect(facts).toContain("someone has it, accepted");
    expect(facts).not.toContain("Tom");
    expect(facts).toContain(`the time that stands: ${dayWord(eta, TZ)} at ${at(eta)}`);
    expect(facts).not.toContain("nobody has accepted it since");
    expect(second.source).toBe("rules");
    expect(second.suggestedReply).not.toMatch(/can't give you a time/);
  });

  it("the draft after 'not fixed' says only what is true: back with the one who worked on it; 'I've asked …' after 'Ask Tom'; another person after a hand-over", async () => {
    const r = await room();
    await r.finish(r.fix!.id);
    await r.tap("No, still not working", "confirm_no");
    expect((await r.copilot.suggest(r.conv.id)).suggestedReply).toBe("They told us it was done, and it is still not right for you. It is back with the technician who worked on it.");
    const ask = (await r.cb.detail(r.c.id, LENA, { team: "guest_communication" })).fix.callouts.find((x) => x.kind === "not_fixed") as { question: string };
    await r.s.conversations.post(r.conv.id, { role: "staff", text: ask.question, audience: "team", author: { id: "lena", name: "Lena Meyer" } }, lena);
    expect((await r.copilot.suggest(r.conv.id)).suggestedReply).toBe("They told us it was done, and it is still not right for you. I've asked the technician who worked on it to look at it again.");
    await r.s.tickets.assign(r.fix!.id, { assignee: "Erik Lange" }, lena);
    await r.settle();
    expect((await r.copilot.suggest(r.conv.id)).suggestedReply).toBe("They told us it was done, and it is still not right for you. Another technician has it now.");
    expect((await r.view()).guestStatus).not.toContain("worked on it");
  });

  it("the guard: accepted or done contradicts 'nobody'; a standing time contradicts 'no time'; a withdrawn time does not; a draft it cannot check is replaced", () => {
    const rules = { suggestedReply: "Rules' draft.", watchOuts: [], source: "rules" } as never;
    const h = (x: Partial<JobHistory>): JobHistory => ({ assignee: null, accepted: false, acceptedAt: null, eta: null, etaWithdrawn: false, status: "todo", onHold: false, holdSince: null, etaAtHold: null, doneAt: null, notFixedAt: null, backWithSame: false, askedAgainAt: null, ...x });
    const draft = (t: string, more: object = {}) => ({ suggestedReply: t, watchOuts: [], source: "model", ...more }) as never;
    const out = (s: unknown) => (s as { suggestedReply: string; source: string });
    expect(out(guarded(draft("Nobody has accepted it yet."), h({ accepted: true, acceptedAt: new Date(), assignee: "Tom" }), rules)).suggestedReply).toBe("Rules' draft.");
    expect(out(guarded(draft("Nobody has it yet."), h({ assignee: "Tom", notFixedAt: new Date(), backWithSame: true }), rules)).suggestedReply).toBe("Nobody has it yet.");
    expect(out(guarded(draft("I can't give you a time yet."), h({ accepted: true, eta: new Date() }), rules)).source).toBe("rules");
    expect(out(guarded(draft("There is no time yet."), h({ etaWithdrawn: true }), rules)).suggestedReply).toBe("There is no time yet.");
    expect(out(guarded(draft("Niemand hat es bisher angenommen.", { replyLanguage: "de" }), h({}), rules)).source).toBe("rules");
    expect(out(guarded(draft("Er kommt um 12:10.", { replyLanguage: "de", suggestedReplyEnglish: "He comes at 12:10." }), h({ accepted: true, eta: new Date() }), rules)).source).toBe("model");
  });

  it("no rules' draft repeats the question Fixie just asked; the Fix tab says Fixie asked", async () => {
    const r = await room();
    await r.takeOver();
    await r.s.conversations.post(r.conv.id, { role: "staff", text: "Hi Anna, Lena here. The technician is on it.", audience: "everyone" }, lena);
    await r.finish(r.fix!.id);
    expect((await r.copilot.suggest(r.conv.id)).suggestedReply).not.toBe(QUESTION);
    const d = await r.cb.detail(r.c.id, { staffId: "mia", name: "Mia Fischer" }, {});
    expect(JSON.stringify(d.fix.callouts)).toMatch(/Fixie asked Anna at \d\d:\d\d whether it works\. Waiting for the answer\./);
    expect(notFixedDraft("cleaning", { backWithSame: true, assigned: true, asked: false })).toBe("They told us it was done, and it is still not right for you. It is back with the cleaner who worked on it.");
  });
});

describe("what the guest reads", () => {
  it("a colleague answers: the line says facts only, and the same state is not set again in another form", async () => {
    const r = await room();
    await r.takeOver();
    await r.s.tickets.assign(r.fix!.id, { assignee: "Tom Weber" }, tom);
    await r.s.tickets.changeStatus(r.fix!.id, { to: "acknowledged" }, tom);
    await r.settle();
    expect((await r.view()).guestStatus).toBe("A technician has taken your case.");
    // Taken is the guest's event line: nothing said in the chat while the colleague answers.
    expect((await r.visible()).filter((m) => m.kind === "update")).toEqual([]);
    // Handed back to Fixie, then an unrelated event: the line keeps its short form.
    await r.s.workflow.answerGuest(r.conv.id, { mode: "agent", assigneeId: null }, lena);
    await r.s.tickets.changePriority(r.fix!.id, { to: "p1" }, lena);
    await r.settle();
    expect((await r.view()).guestStatus).toBe("A technician has taken your case.");
    expect((await r.visible()).filter((m) => m.kind === "update")).toEqual([]);
  });

  it("assigned but not accepted keeps the escalation's line", async () => {
    const r = await room();
    await r.s.tickets.assign(r.fix!.id, { assignee: "Tom Weber" }, tom);
    await r.settle();
    expect(await r.view()).toMatchObject({ progress: "waiting", guestStatus: "Thanks for trying. I've asked for a technician to fix the boiler. I'll tell you here as soon as someone is on the way." });
  });

  it("a changed time says what it was", async () => {
    const r = await room();
    const eta = new Date(Date.now() + 40 * 60_000);
    const later = new Date(Date.now() + 70 * 60_000);
    await r.s.tickets.setEta(r.fix!.id, { eta: eta.toISOString() }, tom);
    await r.settle();
    await r.s.tickets.setEta(r.fix!.id, { eta: later.toISOString() }, tom);
    await r.settle();
    expect((await r.view()).guestStatus).toBe(`New time: around ${at(later)} (it was ${at(eta)}).`);
  });

  it("'The time we gave you no longer holds' only when a time stood when the hold began, and once", async () => {
    // A hand-back cleared the time and the guest was told; then a hold: not said again.
    const r = await room();
    await r.s.tickets.take(r.fix!.id, { assignee: "Tom Weber", eta: new Date(Date.now() + 40 * 60_000).toISOString() }, tom);
    await r.settle();
    await r.s.tickets.assign(r.fix!.id, { assignee: null }, lena);
    await r.settle();
    expect((await r.view()).guestStatus).toBe(genericGuestComms.timeWithdrawn);
    await r.s.tickets.take(r.fix!.id, { assignee: "Tom Weber" }, tom);
    await r.s.tickets.changeStatus(r.fix!.id, { to: "blocked", reason: "Part on order" }, tom);
    await r.settle();
    expect((await r.view()).guestStatus).toBe("This is on hold for now. I'll write to you here when I know more.");

    // A time stood, the owner is asked, then declines: the sentence once, not again with the new reason.
    await fresh();
    const q = await room();
    await q.s.tickets.take(q.fix!.id, { assignee: "Tom Weber", eta: new Date(Date.now() + 40 * 60_000).toISOString() }, tom);
    await q.settle();
    await q.s.owners.estimate(q.fix!.id, { amountEur: 850, note: "New heat exchanger" }, tom);
    await q.settle();
    expect((await q.view()).guestStatus).toBe("This needs an approval before the work can go on. The time we gave you no longer holds. I'll write to you here when I know more.");
    const helga: Actor = { type: "owner", ownerId: "o1", name: "Helga Weber" };
    await q.s.owners.decide(q.fix!.id, "o1", { approved: false, note: null }, helga);
    await q.settle();
    // The hold is an event line, so the chat never repeats it; the line says the time once, not again with the new reason.
    expect((await q.visible()).filter((m) => m.text.includes("The time we gave you no longer holds."))).toEqual([]);
    expect((await q.view()).guestStatus).not.toContain("The time we gave you no longer holds.");
  });

  it("no hold reason reaching the guest carries a name, a team, an amount or the word owner", async () => {
    const lines: string[] = [];
    for (const mode of ["agent", "human"] as const) {
      const a = await room();
      if (mode === "human") await a.takeOver();
      await a.s.tickets.take(a.fix!.id, { assignee: "Tom Weber", eta: new Date(Date.now() + 40 * 60_000).toISOString() }, tom);
      await a.settle();
      await a.s.owners.estimate(a.fix!.id, { amountEur: 850, note: "New heat exchanger from Junkers" }, tom);
      await a.settle();
      lines.push((await a.view()).guestStatus!, ...(await a.visible()).filter((m) => m.kind === "update").map((m) => m.text));
      await fresh();
      const b = await room();
      if (mode === "human") await b.takeOver();
      await b.s.tickets.take(b.fix!.id, { assignee: "Tom Weber" }, tom);
      await b.s.tickets.changeStatus(b.fix!.id, { to: "blocked", reason: "Helga Weber must OK the €850 part, Maintenance Berlin waits" }, tom);
      await b.settle();
      lines.push((await b.view()).guestStatus!, ...(await b.visible()).filter((m) => m.kind === "update").map((m) => m.text));
      await fresh();
    }
    const holds = lines.filter((l) => /hold|approval/i.test(l));
    expect(holds.length).toBeGreaterThanOrEqual(4);
    for (const l of holds) expect(l, l).not.toMatch(/owner|€|\d|eur|helga|weber|tom|maintenance|junkers|heat exchanger/i);
  });

  it("'New time' with two times passes the translation check; a lost time is refused", () => {
    const src = "New time: around 14:56 (it was 14:06).";
    expect(plausible(src, "Neue Zeit: gegen 14:56 (vorher 14:06).", "de")).toBe(true);
    expect(plausible(src, "Neue Zeit: gegen 14:56.", "de")).toBe(false);
  });

  it("offeredChips: the confirm answers stay after a colleague's message while the question is open; nothing else does", async () => {
    const r = await room();
    await r.takeOver();
    await r.finish(r.fix!.id);
    await r.s.conversations.post(r.conv.id, { role: "staff", text: "Hi Anna, could you check the shower too?", audience: "everyone" }, lena);
    const said = await r.s.conversations.messages(r.conv.id, { includeInternal: false });
    const presence = { mode: "human" as const, staffName: "Lena Meyer", people: [], asked: [] };
    expect(offeredChips({ view: await r.view(), presence, said })).toEqual(["confirm_yes", "confirm_no"]);
    expect(offeredChips({ view: { ...(await r.view()), stage: "visit" }, presence, said })).toEqual([]);
  });
});


describe("is it fixed: more cases", () => {
  it("Fixie answers: a double tap reopens once and says it once; the second tap and 'Yes' after 'No' change nothing, are answered in one line, and leave nobody waiting", async () => {
    const mock = scriptedModel([{ text: "I'm sure it's fixed now!" }]);
    const r = await room({ model: mock.model });
    await r.finish(r.fix!.id);
    await Promise.all([r.tap("No, still not working", "confirm_no"), r.tap("No, still not working", "confirm_no")]);
    expect(await r.notFixedReopens(r.fix!.id)).toBe(1);
    expect((await r.visible()).filter((m) => m.text === `${SORRY} ${BACK}`)).toHaveLength(1);
    expect((await r.visible()).filter((m) => m.text === NOTED)).toHaveLength(1);
    await r.tap("Yes, it works", "confirm_yes");
    expect((await r.visible()).at(-1)).toMatchObject({ kind: "update", text: WHILE_OPEN });
    expect((await r.s.cases.get(r.c.id)).status).not.toBe("resolved");
    expect(mock.prompts).toHaveLength(0);
    expect(await r.waitsLater()).toMatchObject({ sql: false, unansweredSince: null });
  });

  it("a 'No' tapped after the case was closed by 'Yes' (a second screen): the case stays closed, the guest is answered, nobody waits", async () => {
    const r = await room();
    await r.finish(r.fix!.id);
    const offered = await r.streams.chipsOffered(r.conv.id);
    expect(offered).toContain("confirm_no");
    // Both arrive while the question is open (two screens): the "No" was offered when it arrived and
    // waits in the queue behind the "Yes", which closes the case; then the "No" gets its turn.
    const no = await r.s.conversations.post(r.conv.id, { role: "guest", text: "No, still not working", audience: "everyone", chip: "confirm_no" }, { type: "guest" });
    await r.tap("Yes, it works", "confirm_yes");
    expect(await r.chat.answerByChip(r.conv.id, "confirm_no", no.id)).toBe(false);
    await r.settle();
    expect((await r.s.cases.get(r.c.id)).status).toBe("resolved");
    expect((await r.s.tickets.get(r.fix!.id)).status).toBe("done");
    expect((await r.visible()).find((m) => m.answersMessageId === no.id)).toMatchObject({ kind: "update", text: AFTER_CLOSED });
    expect(await r.waitsLater()).toMatchObject({ sql: false, unansweredSince: null });
  });

  it("the concierge's own 'it is fixed' is refused while the job is not marked done", async () => {
    const r = await room();
    await r.finish(r.fix!.id);
    await r.tap("No, still not working", "confirm_no");
    const agents = new AgentsService(r.s.cases, r.s.tickets, r.s.workflow);
    const out = await agents.deps.concierge.confirmFixed({ conversationId: r.conv.id, reservationId: "r1" });
    expect(out.refused).toMatch(/^Nothing was closed/);
    expect((await r.s.cases.get(r.c.id)).status).not.toBe("resolved");
  });

  it("typed 'still not working, I want a person': the job is reopened and the person is called, not only promised", async () => {
    const r = await room();
    await r.finish(r.fix!.id);
    const res = await r.s.workflow.escalate({ caseId: r.c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: true, note: "Still cold, wants a person." }, concierge);
    await r.settle();
    expect((await r.s.tickets.get(r.fix!.id)).status).toBe("todo");
    expect(res.tickets.some((t) => t.team === "guest_communication")).toBe(true);
    expect(res.guestMessage).toBe(`${BACK} I've passed this to our team, and a colleague will answer you here.`);
    expect((await r.s.conversations.get(r.conv.id)).members.some((m) => m.id === "lena")).toBe(true);
  });

  it("the Fix tab's command acts on the case it names, and only when that case's question is open", async () => {
    const r = await room();
    await r.takeOver();
    await r.finish(r.fix!.id);
    await r.chat.turn(r.conv.id, "still not working").pipeTo(new WritableStream());
    await r.settle();
    // Another guest's case, its job not done: its question is not open; nothing happens to Anna's.
    const em = orm.em.fork();
    em.create(ReservationSchema, legacyReservation({ id: "r2", code: "R-2", unit: "u2", guest: { name: "Ben Test", email: "ben@example.com", language: "en" }, checkIn: new Date(Date.now() - 86_400_000), checkOut: new Date(Date.now() + 2 * 86_400_000), guests: 2, channel: "direct", status: "in_house", purpose: "leisure" }));
    await em.flush();
    const conv2 = await r.s.conversations.findOrStart({ reservationId: "r2", channel: "app_chat" });
    await r.s.conversations.post(conv2.id, { role: "guest", text: "The wifi is down", audience: "everyone" }, { type: "guest" });
    const other = await r.s.cases.open({ conversationId: conv2.id, playbookId: "wifi_down", summary: "Wifi" }, concierge);
    expect(other.id).not.toBe(r.c.id);
    expect(await r.s.workflow.answerFromWords(other.id, "no", lena)).toBeNull();
    expect((await r.s.tickets.get(r.fix!.id)).status).toBe("done");
    expect(await r.s.workflow.answerFromWords(r.c.id, "no", lena)).toBe("reopened");
  });

  it("'Close without Anna's answer': not before two hours with no word; then closed, recorded, and nothing thanks her", async () => {
    const r = await room();
    await r.takeOver();
    await r.finish(r.fix!.id);
    expect((await r.cb.detail(r.c.id, LENA, { team: "guest_communication" })).fix.closeWithoutAnswer).toBeUndefined();
    expect(await r.s.workflow.closeWithoutAnswer(r.c.id, lena)).toBeNull();
    const later = new Date(Date.now() + 2 * 60 * 60_000 + 60_000);
    expect(await r.s.workflow.closeWithoutAnswer(r.c.id, lena, later)).toMatchObject({ status: "resolved", guestStatus: "We have closed this. Write here if it is not right." });
    const said = await r.s.conversations.messages(r.conv.id, { includeInternal: true });
    expect(said.filter((m) => m.internal).at(-1)?.text).toBe("Lena closed it without Anna's answer: Anna did not confirm that it is fixed.");
    expect(said.some((m) => m.text.includes("thanks for confirming"))).toBe(false);
    // The guest app's headline: "Closed", never "Fixed" (nobody confirmed it).
    expect(await r.view()).toMatchObject({ stage: "fixed", closedUnconfirmed: true });
    expect((await r.visible()).at(-1)).toMatchObject({ kind: "update", text: "We have closed this. Write here if it is not right." });
  });

  it("after check-out, a guest who wrote since the question: closed 'after Anna checked out', not 'without Anna's answer'", async () => {
    const r = await room();
    await r.takeOver();
    await r.finish(r.fix!.id);
    await r.chat.turn(r.conv.id, "I'm at the airport now").pipeTo(new WritableStream());
    await r.settle();
    const out = new Date(Date.now() + 30 * 86_400_000);
    expect(await r.s.workflow.closeWithoutAnswer(r.c.id, lena, out)).toMatchObject({ status: "resolved" });
    const said = await r.s.conversations.messages(r.conv.id, { includeInternal: true });
    expect(said.filter((m) => m.internal).at(-1)?.text).toBe("Lena closed it after Anna checked out. Anna did not confirm that it is fixed.");
  });

  it("a job in progress given to someone else is To do again; the copilot's facts and the ticket agree", async () => {
    const r = await room();
    await r.s.tickets.take(r.fix!.id, { assignee: "Tom Weber" }, tom);
    await r.s.tickets.changeStatus(r.fix!.id, { to: "in_progress" }, tom);
    await r.s.tickets.assign(r.fix!.id, { assignee: "Erik Lange" }, lena);
    await r.settle();
    expect((await r.s.tickets.get(r.fix!.id)).status).toBe("todo");
    const inbox = new RoomFactsService(orm.em, r.s.conversations, new JobViewService(orm.em, r.s.conversations));
    expect(await inbox.jobHistory(r.fix!.id)).toMatchObject({ assignee: "Erik Lange", accepted: false, status: "todo" });
  });
});

describe("a tap in a round, a stale tap", () => {
  it("a round that read a tapped 'No' and typed words: the tap is applied by rule in its own round, the words still reach the concierge, and a restart reads neither again", async () => {
    const mock = scriptedModel([{ text: "About the tap in the bathroom: I've noted it for the technician." }]);
    const r = await room({ model: mock.model });
    await r.finish(r.fix!.id);
    let open!: () => void;
    const settled = new Promise<void>((res) => (open = res));
    r.chat.settleWait = () => settled;
    r.chat.lonelyAfterMs = Number.POSITIVE_INFINITY;
    const a = drain(r.chat.turn(r.conv.id, "No, still not working", [], "confirm_no"));
    const b = drain(r.chat.turn(r.conv.id, "and the bathroom tap drips too", []));
    for (let i = 0; i < 200 && (await r.s.conversations.messages(r.conv.id, { includeInternal: false })).filter((m) => m.role === "guest").length < 3; i++) await new Promise((res) => setTimeout(res, 10));
    open();
    await Promise.all([a, b]);
    await r.settle();
    expect(await r.notFixedReopens(r.fix!.id)).toBe(1);
    const all = await r.s.conversations.messages(r.conv.id, { includeInternal: false });
    const tap = all.find((m) => m.chip === "confirm_no")!;
    const words = all.find((m) => m.text === "and the bathroom tap drips too")!;
    // The tap has a round of its own, and the rule's reply carries it: it stands right before its reply.
    expect(tap.round).toBe(tap.id);
    expect(all.find((m) => m.answersMessageId === tap.id)).toMatchObject({ kind: "update", text: `${SORRY} ${BACK}`, round: tap.id });
    // The words went to the concierge (once), in a round of their own, and it answered them.
    expect(words.round).toBeTruthy();
    expect(words.round).not.toBe(tap.id);
    expect(mock.prompts).toHaveLength(1);
    expect(JSON.stringify(mock.prompts[0])).toContain("bathroom tap drips");
    expect(all.some((m) => m.role === "agent" && m.round === words.round && m.text.startsWith("About the tap"))).toBe(true);
    // A restarted api finds nothing unread here.
    const fresh = new ChatService(new AgentsService(r.s.cases, r.s.tickets, r.s.workflow, mock.model), r.s.conversations, r.streams, r.s.workflow);
    (fresh as unknown as { startedAt: string }).startedAt = new Date(Date.now() + 1000).toISOString();
    expect(await fresh.catchUp()).not.toContain(r.conv.id);
  });

  it("a tap resent from the outbox after its question passed (not offered when it arrives): never applied, answered, in its own round", async () => {
    const r = await room();
    // The question is not open (the job is not done): a resent "No" changes nothing.
    await r.tap("No, still not working", "confirm_no");
    const said = (await r.s.conversations.messages(r.conv.id, { includeInternal: false })).filter((m) => m.role === "guest").at(-1)!;
    expect(said.chip ?? null).toBeNull();
    expect(said.round).toBe(said.id);
    expect((await r.visible()).at(-1)).toMatchObject({ kind: "update", text: NOTED, answersMessageId: said.id, round: said.id });
    expect(await r.notFixedReopens(r.fix!.id)).toBe(0);
  });

  it("a tap that says the opposite of what happened: 'No' after the case closed, 'Yes' while the job is open again: a true line, and the team is told", async () => {
    const r = await room();
    await r.finish(r.fix!.id);
    await r.tap("No, still not working", "confirm_no");
    // An old screen still shows the question: "Yes" while the job is open again.
    await r.tap("Yes, it works", "confirm_yes");
    expect((await r.visible()).at(-1)).toMatchObject({ kind: "update", text: "Thanks. I've passed that on to the team." });
    let notes = (await r.s.conversations.messages(r.conv.id, { includeInternal: true })).filter((m) => m.internal);
    expect(notes.at(-1)?.text).toMatch(/^Anna tapped “Yes, it works” while “.+” is open again\. Check whether the job is still needed\.$/);
    expect((await r.s.tickets.get(r.fix!.id)).status).toBe("todo");
    // Done again, "Yes", then a "No" from another screen after the case closed.
    await r.s.tickets.changeStatus(r.fix!.id, { to: "acknowledged" }, tom);
    await r.s.tickets.changeStatus(r.fix!.id, { to: "done" }, tom);
    await r.settle();
    await r.tap("Yes, it works", "confirm_yes");
    expect((await r.s.cases.get(r.c.id)).status).toBe("resolved");
    await r.tap("No, still not working", "confirm_no");
    expect((await r.visible()).at(-1)).toMatchObject({ kind: "update", text: "This is closed. Write here what is still not right." });
    notes = (await r.s.conversations.messages(r.conv.id, { includeInternal: true })).filter((m) => m.internal);
    expect(notes.at(-1)?.text).toBe("Anna tapped “No, still not working” after the case was closed. Fixie asked Anna to write what is still not right.");
    expect((await r.s.cases.get(r.c.id)).status).toBe("resolved");
    expect(await r.waitsLater()).toMatchObject({ sql: false, unansweredSince: null });
  });
});

describe("facts-only forms", () => {
  it("drop the promise, keep the facts", () => {
    expect(factsOnly("This is on hold for now. The time we gave you no longer holds. I'll write to you here when I know more.")).toBe("This is on hold for now. The time we gave you no longer holds.");
    expect(factsOnly("The technician is running late. We're checking with them, and I'll write to you here.")).toBe("The technician is running late. We're checking with them.");
    expect(factsOnly("A colleague has taken this on. I'll tell you here when they are on the way with a key.")).toBe("A colleague has taken this on.");
    expect(factsOnly(BACK)).toBe(BACK_FACTS);
    expect(factsOnly("The repair is approved. I'll tell you here when there is a time.")).toBe("The repair is approved.");
    // Only a promise: its time as a fact, never the promise (early check-in's "I'll confirm by {eta}.").
    expect(factsOnly("I'll confirm by 14:00.")).toBe("Expected by 14:00.");
    expect(factsOnly("I'll write to you here.")).toBe("");
    expect(factsOnly("We’ll be in touch.")).toBe("");
    expect(factsOnly("The part is ordered and I’ll write when it arrives.")).toBe("The part is ordered.");
    expect(factsOnly("The technician is running late. We'll write to you here.")).toBe("The technician is running late.");
    expect(factsOnly(genericGuestComms.timeWithdrawn)).toBe("The time we gave you no longer holds.");
    for (const line of Object.values(genericGuestComms)) if (typeof line === "string") expect(factsOnly(line), line).not.toMatch(/\b(I|We)(['’]ll| will)\b/i);
  });
});
