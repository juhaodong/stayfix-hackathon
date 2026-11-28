import type { MikroORM } from "@mikro-orm/postgresql";
import type { UIMessage, UIMessageChunk } from "ai";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { AssistantService } from "../src/assistant/assistant.service.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { createTestOrm, resetDb, services } from "./db.js";
import { scriptedModel } from "./mock-model.js";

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

it("answers in the side panel, knowing which ticket is on screen", async () => {
  const s = services(orm);
  const t = await s.tickets.create({ caseId: null, title: "Leak under the sink", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p2", slaMinutes: null, playbookStep: null, guestFacing: false }, { type: "system" });
  const { model, prompts } = scriptedModel([{ tools: [{ name: "get_ticket", input: { key: t.key } }] }, { text: `${t.key} is waiting for maintenance.` }]);
  const board = new JobViewService(orm.em, s.conversations);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, model, board, new ApartmentsService(orm.em, board, new CaseViewService(orm.em, noDocuments)));
  const assistant = new AssistantService(agents, board, new RoomFactsService(orm.em, s.conversations, board), new ApartmentsService(orm.em, board, new CaseViewService(orm.em, noDocuments)), s.conversations);

  const ask: UIMessage = { id: "m1", role: "user", parts: [{ type: "text", text: "what's going on with this ticket?" }] };
  const chunks: UIMessageChunk[] = [];
  for await (const c of assistant.chat([ask], { path: "/", ticketKey: t.key }, { type: "staff", staffId: "lena", name: "Lena" }) as unknown as AsyncIterable<UIMessageChunk>) chunks.push(c);

  const text = chunks.flatMap((c) => (c.type === "text-delta" ? [c.delta] : [])).join("");
  expect(text).toBe(`${t.key} is waiting for maintenance.`);
  expect(chunks.some((c) => c.type === "data-activity")).toBe(true);
  expect(JSON.stringify(prompts[0])).toContain(`means ${t.key}`);
  expect(JSON.stringify(prompts[0])).toContain("ops console side panel, with Lena");
});

it("joins a guest's room when a colleague writes @Fixie, and answers team-only", async () => {
  const s = services(orm);
  const { model } = scriptedModel([{ text: "Nothing is open for this apartment yet." }]);
  const board = new JobViewService(orm.em, s.conversations);
  const apartments = new ApartmentsService(orm.em, board, new CaseViewService(orm.em, noDocuments));
  const assistant = new AssistantService(new AgentsService(s.cases, s.tickets, s.workflow, model, board, apartments), board, new RoomFactsService(orm.em, s.conversations, board), apartments, s.conversations);
  const lena = { type: "staff" as const, staffId: "lena", name: "Lena Meyer" };
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water", audience: "everyone" }, { type: "guest" });

  // A team-only message without the mention does nothing.
  await s.conversations.post(conv.id, { role: "staff", text: "Looking into it", audience: "team" }, lena);
  await assistant.onMessage(s.published.findLast((e) => e.type === "message.received")!);
  expect(await s.conversations.messages(conv.id, { includeInternal: true })).toHaveLength(2);

  await s.conversations.post(conv.id, { role: "staff", text: "@Fixie anything open here?", audience: "team" }, lena);
  await assistant.onMessage(s.published.findLast((e) => e.type === "message.received")!);

  const all = await s.conversations.messages(conv.id, { includeInternal: true });
  expect(all.at(-1)).toMatchObject({ role: "agent", audience: "team", author: { id: "fixie", name: "Fixie" }, text: "Nothing is open for this apartment yet." });
  expect((await s.conversations.get(conv.id)).members.map((m) => m.id)).toEqual(["lena", "fixie"]);
  // The guest sees none of the team's talk.
  expect((await s.conversations.messages(conv.id, { includeInternal: false })).map((m) => m.role)).toEqual(["guest"]);
});
