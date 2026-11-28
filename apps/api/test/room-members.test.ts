/**
 * Who is in a room and who answers the guest are rows of `conversation_member`, a
 * colleague's name only in `staff`. The contract keeps its shape: `members`, `assigneeId`,
 * `assigneeName` are derived from the rows.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { FIXIE_MEMBER, type Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ConversationMemberSchema, PersonSchema } from "../src/entities/index.js";
import { createTestOrm, resetDb, services } from "./db.js";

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

const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const rows = (conversationId: string) => orm.em.fork().find(ConversationMemberSchema, { conversation: conversationId }, { orderBy: { joinedAt: "asc" } });

describe("the room's people", () => {
  it("starts with the guest's row; a colleague who writes joins; their name comes from staff", async () => {
    const s = services(orm);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    expect((await rows(conv.id)).map((m) => m.kind)).toEqual(["guest"]);
    await s.conversations.post(conv.id, { role: "staff", text: "Hi, I'm Lena.", audience: "everyone" }, lena);
    expect(await s.conversations.get(conv.id)).toMatchObject({ members: [{ id: "lena", name: "Lena Meyer" }], assigneeId: null });
    expect((await rows(conv.id)).map((m) => [m.kind, m.staff?.id ?? null])).toEqual([["guest", null], ["staff", "lena"]]);
  });

  it("answering: one row says it, the contract derives the assignee; handing back clears it, the colleague stays", async () => {
    const s = services(orm);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await s.conversations.setMode(conv.id, { mode: "assisted", assigneeId: "lena" }, lena);
    expect(await s.conversations.get(conv.id)).toMatchObject({ mode: "assisted", assigneeId: "lena", assigneeName: "Lena Meyer", members: [{ id: "lena" }] });
    expect((await rows(conv.id)).filter((m) => m.answering).map((m) => m.staff?.id)).toEqual(["lena"]);
    await s.conversations.setMode(conv.id, { mode: "agent", assigneeId: null }, lena);
    expect(await s.conversations.get(conv.id)).toMatchObject({ mode: "agent", assigneeId: null, assigneeName: null, members: [{ id: "lena" }] });
    expect((await rows(conv.id)).some((m) => m.answering)).toBe(false);
  });

  it("leaving keeps the row with left_at; coming back is a new row", async () => {
    const s = services(orm);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const lenaMember = { id: "lena", name: "Lena Meyer" };
    await s.conversations.setMember(conv.id, lenaMember, true, lena);
    await s.conversations.setMember(conv.id, lenaMember, true, lena);
    await s.conversations.setMember(conv.id, lenaMember, false, lena);
    expect((await s.conversations.get(conv.id)).members).toEqual([]);
    await s.conversations.setMember(conv.id, lenaMember, true, lena);
    const staffRows = (await rows(conv.id)).filter((m) => m.kind === "staff");
    expect(staffRows.map((m) => !!m.leftAt)).toEqual([true, false]);
    expect((await s.conversations.get(conv.id)).members).toEqual([lenaMember]);
  });

  it("Fixie is an agent's row; someone who is no colleague is not added and nobody is created", async () => {
    const s = services(orm);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await s.conversations.setMember(conv.id, FIXIE_MEMBER, true, lena);
    const before = await orm.em.fork().count(PersonSchema, {});
    await s.conversations.setMember(conv.id, { id: "nobody", name: "No Body" }, true, lena);
    expect(await orm.em.fork().count(PersonSchema, {})).toBe(before);
    expect((await s.conversations.get(conv.id)).members).toEqual([FIXIE_MEMBER]);
    expect((await rows(conv.id)).map((m) => [m.kind, m.agentId])).toEqual([["guest", null], ["agent", "fixie"]]);
  });

  it("a team case's room starts with whoever opened it, and no guest row", async () => {
    const s = services(orm);
    const c = await s.cases.openTeam({ unitId: "u1", playbookId: "other", summary: "Bulb out", wholeBuilding: false }, lena);
    const conv = await s.conversations.get(c.conversationId);
    expect(conv.members).toEqual([{ id: "lena", name: "Lena Meyer" }]);
    expect((await rows(conv.id)).map((m) => m.kind)).toEqual(["staff"]);
  });
});
