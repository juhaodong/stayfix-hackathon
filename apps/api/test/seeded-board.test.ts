/**
 * The demo seed's opening board holds still. Ten minutes after seeding, the first card for
 * guest comms is still the guest who asked for a person, and no other seeded guest waits for an answer.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { seedBase } from "../src/seed/base.js";
import { seedDemo } from "../src/seed/demo.js";
import { CAST } from "../src/seed/cast.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTestOrm, services } from "./db.js";

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});

it("opens on the guest who asked for a person, and keeps it there", async () => {
  await seedBase(orm);
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle });

  const lena = { staffId: "lena", name: "Lena Meyer" };
  const cb = new CaseViewService(orm.em, noDocuments);
  for (const minutes of [0, 10]) {
    const now = new Date(Date.now() + minutes * 60_000);
    const board = await cb.board({ scope: "all", team: "guest_comms" }, lena, now);
    expect(board.needsYou[0]).toMatchObject({ guestName: "Anna Nguyen", place: "VIE-NEU-101", needsYou: { reason: "guest_waiting", headline: "Anna Nguyen asked for a person" } });
    expect(board.needsYou.filter((c) => c.needsYou?.reason === "guest_waiting").map((c) => c.guestName)).toEqual(["Anna Nguyen"]);
    // Nobody else's chat ends on an unanswered guest line.
    expect(board.chatting.map((c) => c.line).filter((l) => l.endsWith("Nobody has answered."))).toEqual([]);
  }
  // Lena without a team: Anna first; the lift waits for the owner, a named other person.
  const all = await cb.board({ scope: "all" }, lena, new Date(Date.now() + 10 * 60_000));
  expect(all.needsYou[0]).toMatchObject({ title: "Wi-Fi not working", needsYou: { reason: "guest_waiting" } });
  expect(all.waitingForOthers?.map((c) => [c.title, c.needsYou?.reason, c.waitingFor?.name])).toEqual([["Lift out of order", "blocked", "Helga Weber"]]);

  // The jobs' room lines ran: the lift's room says who took it and that the owner was asked.
  const lift = all.waitingForOthers![0]!;
  const panel = await cb.detail(lift.caseId, lena);
  const room = (await s.conversations.messages(panel.conversationId, { includeInternal: true })).map((m) => m.text);
  expect(room.some((t) => /^Erik Lange \(.+\) took “.+” and joined the room\.$/.test(t))).toBe(true);
  expect(room.some((t) => /^The owner was asked to approve €640 for “.+”\.$/.test(t))).toBe(true);
  // The team-only lines in the room are Fixie's, so Fixie is in it too.
  expect(panel.members.map((m) => m.name).sort()).toEqual(["Erik Lange", "Fixie", "Lena Meyer"]);

  // Lena answers Anna: the case is hers and on track a moment later.
  const anna = all.needsYou[0]!;
  const annaConv = (await cb.detail(anna.caseId, lena)).conversationId;
  await s.workflow.answerGuest(annaConv, { mode: "assisted", assigneeId: "lena" }, CAST.lena);
  await s.conversations.post(annaConv, { role: "staff", text: "Hi Anna, I'm Lena. I'm checking the line with the provider now.", audience: "everyone" }, CAST.lena);
  await settle();
  const after = await cb.board({ scope: "all" }, lena, new Date(Date.now() + 60_000));
  expect(after.needsYou.map((c) => c.caseId)).not.toContain(anna.caseId);
  expect(after.onTrack.find((c) => c.caseId === anna.caseId)).toMatchObject({ stage: "assigned", answering: "person", line: expect.stringMatching(/^You have it\. Due /) });
});

