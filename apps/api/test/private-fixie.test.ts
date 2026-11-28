import type { MikroORM } from "@mikro-orm/postgresql";
import type { MessageEvent } from "@nestjs/common";
import { FixieActivity, GuestStreamEvent, type Actor } from "@stayfix/contracts";
import type { Request } from "express";
import type { Subscription } from "rxjs";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { AssistantService } from "../src/assistant/assistant.service.js";
import { FIXIE_ACTIVITY } from "../src/assistant/fixie-activity.js";
import { loadCase } from "../src/documents/record.js";
import { MessageSchema } from "../src/entities/index.js";
import { AccessService } from "../src/http/access.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { StreamRefsService } from "../src/stream/stream-refs.js";
import { StreamController } from "../src/stream/stream.controller.js";
import { StreamService } from "../src/stream/stream.service.js";
import { createTestOrm, resetDb, services, settle } from "./db.js";
import { scriptedModel } from "./mock-model.js";

/**
 * a colleague can ask Fixie privately ("Only you"). The question and Fixie's answer are read by
 * that colleague alone: never by the guest, the owner, another colleague, or any reader on the server
 * (the guest's stream, room facts, the board, papers, Ask Fixie's room context). A colleague's @Fixie
 * to everyone is answered in the group, guest-safe: from what the group has read, without tools.
 */

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
beforeEach(async () => {
  await resetDb(orm);
});

const lena = { type: "staff" as const, staffId: "lena", name: "Lena Meyer" };
const jonas = { type: "staff" as const, staffId: "jonas", name: "Jonas Becker" };
const concierge: Actor = { type: "agent", agentId: "concierge" };
const SECRET = "the owner's limit is 400 euros";

function setup(model?: ReturnType<typeof scriptedModel>["model"]) {
  const s = services(orm);
  const board = new JobViewService(orm.em, s.conversations);
  const apartments = new ApartmentsService(orm.em, board, new CaseViewService(orm.em, noDocuments));
  const access = new AccessService(orm.em);
  const rooms = new RoomFactsService(orm.em, s.conversations, board);
  const assistant = new AssistantService(new AgentsService(s.cases, s.tickets, s.workflow, model, board, apartments), board, rooms, apartments, s.conversations, access, undefined, s.emitter);
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  const said: FixieActivity[] = [];
  s.emitter.on(FIXIE_ACTIVITY, (a: FixieActivity) => said.push(FixieActivity.parse(a)));
  const controller = new ConversationsController(s.conversations, s.workflow);
  return { s, assistant, streams, access, rooms, said, controller };
}

/** Hands a stored message's event to Fixie, as the event bus does. */
async function toFixie(t: ReturnType<typeof setup>, messageId: string) {
  await t.assistant.onMessage(t.s.published.findLast((e) => e.type === "message.received" && e.messageId === messageId)!);
}

/** Anna's room with a case, and a question Lena asks Fixie privately through the console's endpoint. */
async function privateQuestion(t: ReturnType<typeof setup>) {
  const conv = await t.s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await t.s.conversations.post(conv.id, { role: "guest", text: "No hot water", audience: "everyone" }, { type: "guest" });
  const c = await t.s.cases.open({ conversationId: conv.id, caseType: "no_hot_water", summary: "No hot water" }, concierge);
  const asked = await t.controller.post(conv.id, { text: `Is ${SECRET}?`, audience: "private" }, lena);
  await toFixie(t, asked.id);
  await settle(50);
  return { conv, c, asked };
}

it("stores a private question and Fixie's answer with the asker as their only reader", async () => {
  const t = setup(scriptedModel([{ text: `Yes, ${SECRET}.` }]).model);
  const { conv, asked } = await privateQuestion(t);

  expect(asked).toMatchObject({ role: "staff", audience: "private", privateTo: "lena" });
  // Lena reads both; Jonas, the guest's list and a reader without a viewer read neither.
  const lenaSees = await t.controller.messages(conv.id, lena, "1");
  expect(lenaSees.filter((m) => m.privateTo).map((m) => [m.role, m.privateTo])).toEqual([
    ["staff", "lena"],
    ["agent", "lena"],
  ]);
  expect(lenaSees.at(-1)!.text).toContain(SECRET);
  for (const list of [await t.controller.messages(conv.id, jonas, "1"), await t.s.conversations.messages(conv.id, { includeInternal: true }), await t.s.conversations.messages(conv.id, { includeInternal: false })]) {
    expect(list.some((m) => m.privateTo)).toBe(false);
    expect(JSON.stringify(list)).not.toContain(SECRET);
  }
  // A plain query on the table, as every other reader on the server makes one, never finds them.
  expect(await orm.em.fork().count(MessageSchema, { conversation: conv.id, privateTo: { $ne: null } })).toBe(0);
  // Asking Fixie privately is not speaking in the room: Lena did not join it, Fixie still answers the guest.
  const room = await t.s.conversations.get(conv.id);
  expect(room.members.some((m) => m.id === "lena")).toBe(false);
  expect(room.mode).toBe("agent");
});

it("never lets the guest's stream, room facts, the board, papers or Ask Fixie's room context read a private exchange", async () => {
  const t = setup(scriptedModel([{ text: `Yes, ${SECRET}.` }, { text: "Nothing else is open." }]).model);
  const guest: GuestStreamEvent[] = [];
  const conv0 = await t.s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const subs: Subscription[] = [t.streams.guest$(conv0.id).subscribe((e) => guest.push(e))];
  const { conv, c } = await privateQuestion(t);
  subs.forEach((x) => x.unsubscribe());

  expect(JSON.stringify(guest)).not.toContain(SECRET);
  expect(JSON.stringify(await t.streams.guestSnapshot(conv.id))).not.toContain(SECRET);
  expect(JSON.stringify(await t.rooms.of(conv.id))).not.toContain(SECRET);
  const cb = new CaseViewService(orm.em, noDocuments);
  expect(JSON.stringify(await cb.detail(c.id, { staffId: "jonas", name: "Jonas Becker" }))).not.toContain(SECRET);
  expect(JSON.stringify(await cb.detail(c.id, { staffId: "lena", name: "Lena Meyer" }))).not.toContain(SECRET);
  expect(JSON.stringify(await cb.board({ scope: "all" }, { staffId: "jonas", name: "Jonas Becker" }))).not.toContain(SECRET);
  expect(JSON.stringify(await loadCase(orm.em.fork(), c.id))).not.toContain(SECRET);

  // Jonas asks Fixie in a team note: the room Fixie reads for him has no word of Lena's private exchange.
  const prompts = scriptedModel([{ text: "Nothing else is open." }]);
  const t2 = setup(prompts.model);
  const note = await t2.s.conversations.post(conv.id, { role: "staff", text: "@Fixie what is open here?", audience: "team" }, jonas);
  await toFixie(t2, note.id);
  expect(prompts.prompts.length).toBe(1);
  expect(JSON.stringify(prompts.prompts)).not.toContain(SECRET);
});

it("tells only the asker that Fixie is thinking about a private question", async () => {
  const t = setup(scriptedModel([{ text: "Done." }]).model);
  const conv = await t.s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const controller = new StreamController(t.streams, t.access, new StreamRefsService(orm.em));
  const asStaff = (id: string) => ({ method: "GET", header: () => undefined, query: { staff: id } }) as unknown as Request;
  const heard: Record<string, MessageEvent[]> = { lena: [], jonas: [] };
  const subs = [(await controller.ops(asStaff("lena"))).subscribe((e) => heard.lena!.push(e)), (await controller.ops(asStaff("jonas"))).subscribe((e) => heard.jonas!.push(e))];
  const asked = await t.controller.post(conv.id, { text: "What is open here?", audience: "private" }, lena);
  await toFixie(t, asked.id);
  await settle(100);
  subs.forEach((x) => x.unsubscribe());
  const fixie = (events: MessageEvent[]) => events.filter((e) => e.type === "fixie").map((e) => (e.data as FixieActivity).state);
  expect(fixie(heard.lena!)).toEqual(["thinking", "answered"]);
  expect(fixie(heard.jonas!)).toEqual([]);
  expect(t.said.every((a) => a.privateTo === "lena")).toBe(true);
});

it("answers a colleague's @Fixie to everyone in the group, guest-safe: from what the group read, no team notes, no tools", async () => {
  const model = scriptedModel([{ text: "A colleague will look into the boiler today." }]);
  const t = setup(model.model);
  const conv = await t.s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await t.s.conversations.post(conv.id, { role: "guest", text: "The shower is cold", audience: "everyone" }, { type: "guest" });
  await t.s.conversations.post(conv.id, { role: "staff", text: `Team note: ${SECRET}`, audience: "team" }, jonas);
  const asked = await t.controller.post(conv.id, { text: "@Fixie can you tell Anna what happens next?" }, lena);
  await toFixie(t, asked.id);

  const answer = (await t.s.conversations.messages(conv.id, { includeInternal: false })).at(-1)!;
  expect(answer).toMatchObject({ role: "agent", audience: "everyone", author: { id: "fixie" }, text: "A colleague will look into the boiler today." });
  expect(answer.privateTo).toBeUndefined();
  // The model read the group's words and the rules, not the team note.
  const prompt = JSON.stringify(model.prompts);
  expect(prompt).toContain("The shower is cold");
  expect(prompt).toContain("Never give amounts");
  expect(prompt).not.toContain(SECRET);

  // Without the model, Fixie never tells the guest about the server: it says so to the asker alone.
  const none = setup(undefined);
  const again = await none.controller.post(conv.id, { text: "@Fixie what happens next?" }, lena);
  await toFixie(none, again.id);
  const last = (await none.controller.messages(conv.id, lena, "1")).at(-1)!;
  expect(last).toMatchObject({ role: "agent", privateTo: "lena" });
  // The group's last line is Lena's own question: no line from Fixie went to the group.
  const group = await none.s.conversations.messages(conv.id, { includeInternal: false });
  expect(group.at(-1)!.id).toBe(again.id);
  expect(group.filter((m) => m.role === "agent").map((m) => m.id)).toEqual([answer.id]);
});
