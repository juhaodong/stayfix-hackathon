import type { MikroORM } from "@mikro-orm/postgresql";
import { GuestMessage, type Actor, type DomainEvent, type GuestStreamEvent } from "@stayfix/contracts";
import type { Subscription } from "rxjs";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { CopilotService } from "../src/copilot/copilot.service.js";
import { ApartmentFileSchema, AttachmentSchema, MessageSchema } from "../src/entities/index.js";
import { AccessService } from "../src/http/access.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { PlaybookLearner } from "../src/learning/learner.js";
import { JobViewService } from "../src/read/job-view.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { StreamService } from "../src/stream/stream.service.js";
import { createTestOrm, resetDb, services } from "./db.js";
import { scriptedModel } from "./mock-model.js";

/**
 * every message says who reads it, `audience`: `everyone` (the group, the guest too), `team`
 * (a note in the Work drawer) or `private` (a colleague's exchange with Fixie). Only `everyone` ever
 * reaches the guest, the copilot's transcript or what the learner reads as the team's replies. A message's photos are generic attachments owned by it.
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
const concierge: Actor = { type: "agent", agentId: "concierge" };
const TEAM = "TEAM-NOTE-owner-limit-400";
const MINE = "PRIVATE-ask-about-refund";

/** Anna's room with a case, a team note and a private question, and the guest's and Lena's replies. */
async function room(s: ReturnType<typeof services>) {
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, caseType: "no_hot_water", summary: "No hot water" }, concierge);
  const controller = new ConversationsController(s.conversations, s.workflow);
  const team = await controller.post(conv.id, { text: `@maintenance ${TEAM}`, audience: "team" }, lena);
  const mine = await controller.post(conv.id, { text: `@maintenance ${MINE}`, audience: "private" }, lena);
  const reply = await s.conversations.post(conv.id, { role: "staff", text: "Hi Anna, a technician is on the way.", audience: "everyone" }, lena);
  return { conv, c, controller, team, mine, reply };
}

it("stores who reads each message, and keeps the derived `internal` beside it", async () => {
  const s = services(orm);
  const { conv, team, mine, reply } = await room(s);
  expect(team).toMatchObject({ audience: "team", internal: true });
  expect(team.privateTo).toBeUndefined();
  expect(mine).toMatchObject({ audience: "private", internal: true, privateTo: "lena" });
  expect(reply).toMatchObject({ audience: "everyone", internal: false });
  // The event says it too, for every reader that never loads the message.
  const said = (id: string) => s.published.find((e): e is Extract<DomainEvent, { type: "message.received" }> => e.type === "message.received" && e.messageId === id)!;
  expect([said(team.id).audience, said(mine.id).audience, said(reply.id).audience]).toEqual(["team", "private", "everyone"]);
  // A room without a guest has nobody for `everyone` but the team: its lines are the team's.
  const teamCase = await s.tickets.create({ caseId: null, title: "Dishwasher leaks", description: "", team: "property_management", scope: { kind: "unit", unitId: "u2" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  const teamRoom = (await s.cases.get(teamCase.caseId!)).conversationId;
  expect(await s.conversations.post(teamRoom, { role: "staff", text: "On it", audience: "everyone" }, lena)).toMatchObject({ audience: "team" });
  expect(conv.id).toBeTruthy();
});

it("refuses an old client's `internal` and a private message without its reader", async () => {
  const s = services(orm);
  const { conv, controller } = await room(s);
  await expect(controller.post(conv.id, { text: "a note", internal: true }, lena)).rejects.toMatchObject({ status: 400 });
  await expect(s.conversations.post(conv.id, { role: "staff", text: "whose?", audience: "private" }, lena)).rejects.toMatchObject({ status: 400 });
});

it("never lets the guest read a team note or a private exchange: their list, their stream, their snapshot", async () => {
  const s = services(orm);
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  const conv0 = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const live: GuestStreamEvent[] = [];
  // The guest's stream reads each event from the database in order, so on a loaded machine it trails the
  // writes: wait until it has carried the reply, never a fixed time. Being in order, it has then
  // also passed the team note and the private message (both before the reply) through its filter.
  let carried: () => void = () => undefined;
  const replyCarried = new Promise<void>((resolve) => (carried = resolve));
  let replyId: string | null = null;
  const subs: Subscription[] = [
    streams.guest$(conv0.id).subscribe((e) => {
      live.push(e);
      if (e.type === "message" && e.message.id === replyId) carried();
    }),
  ];
  const { conv, team, mine, reply } = await room(s);
  replyId = reply.id;
  if (live.some((e) => e.type === "message" && e.message.id === reply.id)) carried();
  await replyCarried;
  subs.forEach((x) => x.unsubscribe());
  // What the stream was given: the team note and the private message were posted (and passed over).
  expect(s.published.some((e) => e.type === "message.received" && e.messageId === team.id)).toBe(true);
  expect(s.published.some((e) => e.type === "message.received" && e.messageId === mine.id)).toBe(true);
  const guestList = await s.conversations.messages(conv.id, { includeInternal: false });
  expect(guestList.every((m) => m.audience === "everyone")).toBe(true);
  for (const seen of [guestList, live, await streams.guestSnapshot(conv.id)]) {
    expect(JSON.stringify(seen)).not.toContain(TEAM);
    expect(JSON.stringify(seen)).not.toContain(MINE);
  }
  expect(JSON.stringify(live)).toContain("a technician is on the way");
  // The guest's own shape of a message has no reader of a private one and no sources.
  const shape = GuestMessage.parse({ ...guestList[0]!, privateTo: "lena", sources: [{ fileId: "f1" }] });
  expect(shape).not.toHaveProperty("privateTo");
  expect(shape).not.toHaveProperty("sources");
});

it("never carries a message to the guest unless its own row says everyone, whatever its event says", async () => {
  const s = services(orm);
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  const { team } = await room(s);
  const said = s.published.find((e): e is Extract<DomainEvent, { type: "message.received" }> => e.type === "message.received" && e.messageId === team.id)!;
  // An event that wrongly says the team note is for everyone: the row is read and it stays out.
  const out = await streams.toGuest({ ...said, internal: false, audience: "everyone" });
  expect(out.filter((e) => e.type === "message")).toEqual([]);
  expect(JSON.stringify(out)).not.toContain(TEAM);
});

it("keeps team notes and private exchanges out of the copilot's transcript", async () => {
  const s = services(orm);
  const { conv } = await room(s);
  const model = scriptedModel([{ text: JSON.stringify({ suggestedReply: "We are on it.", watchOuts: [] }) }]);
  const inbox = new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations));
  const copilot = new CopilotService(inbox, s.workflow, new AgentsService(s.cases, s.tickets, s.workflow, model.model), s.relocation);
  await copilot.suggest(conv.id);
  const prompt = JSON.stringify(model.prompts);
  expect(prompt).toContain("Conversation so far");
  expect(prompt).not.toContain(MINE);
  // The team note's words never stand in the transcript as something said in the group.
  expect(prompt).not.toContain(`staff: @maintenance ${TEAM}`);
});

it("reads only the team's replies to everyone as what the team said, for learning", async () => {
  const s = services(orm);
  const { c } = await room(s);
  await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, concierge);
  const learner = new PlaybookLearner(orm.em, s.bus, undefined, undefined);
  const read = (await learner.closedCases()).find((x) => x.id === c.id)!;
  expect(read.staffText).toContain("a technician is on the way");
  expect(read.staffText).not.toContain(TEAM);
  expect(read.staffText).not.toContain(MINE);
});

it("keeps a message's photo as a generic attachment owned by that message, readable through its room", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const png = Buffer.from("png-bytes");
  const m = await s.conversations.post(conv.id, { role: "guest", text: "Look", audience: "everyone", photos: [{ mediaType: "image/png", data: png }] }, { type: "guest" });
  const ref = m.attachments[0]!;
  const row = await orm.em.fork().findOneOrFail(AttachmentSchema, ref.id);
  expect(row).toMatchObject({ ownerKind: "message", ownerId: m.id, mediaType: "image/png", size: png.length });
  expect(row.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(await s.conversations.photo(ref.id)).toMatchObject({ conversationId: conv.id, mediaType: "image/png" });
  // Access follows the message to its room: the photo's manager is the room's.
  const access = new AccessService(orm.em);
  const room = (await access.managersOf("conversation", [conv.id])).get(conv.id);
  expect(room).toBeTruthy();
  expect((await access.managersOf("attachment", [ref.id])).get(ref.id)).toBe(room);
  // A file of another owner kind is no message's photo: GET /attachments never serves it.
  await orm.em.fork().getConnection().execute(`insert into attachment (id, owner_kind, owner_id, sha256, media_type, size, data, created_at) values ('att_file', 'apartment_file', 'u1', 'x', 'application/pdf', 1, '\\x33', now())`);
  await expect(s.conversations.photo("att_file")).rejects.toMatchObject({ status: 404 });
  // An apartment file resolves through its `apartment_file` row: without one it belongs to nobody.
  expect((await access.managersOf("attachment", ["att_file"])).has("att_file")).toBe(false);
  // With its row (as the files' writer stores it), it belongs to that row's apartment and its manager.
  const em = orm.em.fork();
  em.create(ApartmentFileSchema, { id: "file_u1", unit: "u1", kind: "manual", title: "Boiler manual", subtitle: "", applianceKind: "boiler", attachmentId: "att_file_u1", mediaType: "application/pdf", pages: 1, version: 1, lineage: "file_u1", replacedBy: null, fixieMayUse: true, uploadedBy: { type: "system" }, createdAt: new Date(), removedAt: null });
  await em.flush();
  await orm.em.fork().getConnection().execute(`insert into attachment (id, owner_kind, owner_id, sha256, media_type, size, data, created_at) values ('att_file_u1', 'apartment_file', 'file_u1', 'x', 'application/pdf', 1, '\\x33', now())`);
  expect((await access.managersOf("attachment", ["att_file_u1"])).get("att_file_u1")).toBe((await access.managersOf("unit", ["u1"])).get("u1"));
  await expect(s.conversations.photo("att_file_u1")).rejects.toMatchObject({ status: 404 });
  expect(await orm.em.fork().count(MessageSchema, { id: m.id })).toBe(1);
});

it("carries a message's sources to colleagues", async () => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const m = await s.conversations.post(conv.id, { role: "agent", text: "The boiler manual says hold the flame button.", audience: "team", sources: [{ fileId: "file_manual", page: 4 }] }, concierge);
  expect(m.sources).toEqual([{ fileId: "file_manual", page: 4 }]);
  expect((await s.conversations.messages(conv.id, { includeInternal: true })).at(-1)!.sources).toEqual([{ fileId: "file_manual", page: 4 }]);
});

it("ties a private message to its reader's staff row: it goes with them, and never falls open", async () => {
  const s = services(orm);
  const { conv, mine } = await room(s);
  const em = orm.em.fork();
  expect(await em.count(MessageSchema, { id: mine.id }, { filters: { notPrivate: false } })).toBe(1);
  await em.getConnection().execute(`delete from "person" where "id" = 'lena'`);
  // The exchange is gone, not turned into a line without a reader that every reader would then see.
  expect(await em.count(MessageSchema, { id: mine.id }, { filters: { notPrivate: false } })).toBe(0);
  expect(JSON.stringify(await s.conversations.messages(conv.id, { includeInternal: true }))).not.toContain(MINE);
  // A reader who is no colleague is refused.
  await expect(s.conversations.post(conv.id, { role: "staff", text: "x", audience: "private", privateTo: "nobody" }, lena)).rejects.toThrow();
});
