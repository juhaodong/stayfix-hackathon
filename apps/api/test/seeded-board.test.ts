/**
 * The demo seed's board holds still. Once Anna writes in the room Lena took, guest comms read the same
 * guests waiting for an answer in the same order ten minutes later, and no chat ends on an unanswered guest line.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startClockAt } from "../src/clock.js";
import { localInstant } from "../src/domain/stays.js";
import { TicketSchema, UnitSchema } from "../src/entities/index.js";
import { CaseViewService } from "../src/read/case-view/service.js";
import { seedBase } from "../src/seed/base.js";
import { DEMO } from "../src/seed/demo.js";
import { seedDemoWithCases } from "./demo-cases.js";
import { CAST } from "../src/seed/cast.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTestOrm, services } from "./db.js";

const ZONE = "Europe/Berlin";
let orm: MikroORM;
let realClock: () => void;
beforeAll(async () => {
  // Anna's F.28 is reported at night: no_heating's heater job is only asked for between 20:00 and 08:00.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(new Date());
  realClock = startClockAt(localInstant(today, "21:00", ZONE));
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
  realClock?.();
});

it("opens on the guests who wait for an answer, Anna among them, and keeps it there", async () => {
  await seedBase(orm);
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  await seedDemoWithCases({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle });

  const lena = { staffId: CAST.lena.staffId, name: CAST.lena.name };
  const cb = new CaseViewService(orm.em);
  const annaRoom = await s.conversations.findOrStart({ reservationId: DEMO.anna.reservationId, channel: "app_chat" });
  await s.conversations.post(annaRoom.id, { role: "guest", text: "The boiler shows F.28 again and the flat is down to 15 degrees.", audience: "everyone" }, { type: "guest" });
  await settle();
  const waiting: string[][] = [];
  for (const minutes of [0, 10]) {
    const now = new Date(Date.now() + minutes * 60_000);
    const board = await cb.board({ scope: "all", team: "guest_communication" }, lena, now);
    waiting.push(board.needsYou.filter((c) => c.needsYou?.reason === "guest_waiting").map((c) => c.guestName ?? ""));
    expect(board.needsYou.find((c) => c.guestName === "Anna Zielińska")).toMatchObject({ place: "Lindenhof Loft 31", needsYou: { reason: "guest_waiting", headline: "Anna Zielińska is waiting for an answer" } });
    expect(board.chatting.map((c) => c.line).filter((l) => l.endsWith("Nobody has answered."))).toEqual([]);
  }
  expect(waiting[0]).toContain("Anna Zielińska");
  expect(waiting[1]).toEqual(waiting[0]);

  // Lena answers Anna: Anna no longer waits for an answer; what is left is the repair nobody has taken.
  const all = await cb.board({ scope: "all" }, lena, new Date(Date.now() + 10 * 60_000));
  const anna = all.needsYou.find((c) => c.guestName === "Anna Zielińska")!;
  const annaConv = (await cb.detail(anna.caseId, lena)).conversationId;
  await s.conversations.post(annaConv, { role: "staff", text: "Hi Anna, I'm Lena. A technician is on the way to the boiler.", audience: "everyone" }, CAST.lena);
  await settle();
  const after = await cb.board({ scope: "all" }, lena, new Date(Date.now() + 60_000));
  expect(after.needsYou.find((c) => c.caseId === anna.caseId)).toMatchObject({ answering: "person", needsYou: { reason: "unassigned", body: expect.stringMatching(/^Nobody has taken it yet\. /) } });

  // The jobs' room lines run: Sophie takes the heater, Jonas the repair, the quote is above the owner's limit, the room says both.
  const em = orm.em.fork();
  const [repair, heater] = await em.find(TicketSchema, { case: anna.caseId, team: "property_management" }, { orderBy: { createdAt: "asc" } });
  expect(heater?.title).toBe("Bring an electric heater to Lindenhof Loft 31");
  await s.tickets.take(heater!.id, { assignee: CAST.sophie.name }, CAST.sophie);
  const unit = await em.findOneOrFail(UnitSchema, DEMO.anna.unitId, { populate: ["owner"] });
  const owner = unit.owner;
  await s.tickets.take(repair!.id, { assignee: CAST.jonas.name }, CAST.jonas);
  await s.owners.estimate(repair!.id, { amountEur: owner.approvalLimitEur + 140 }, CAST.jonas);
  await settle();
  const later = await cb.board({ scope: "all" }, lena, new Date(Date.now() + 60_000));
  expect(later.waitingForOthers?.map((c) => [c.caseId, c.needsYou?.reason, c.waitingFor?.name])).toEqual([[anna.caseId, "blocked", owner.name]]);
  const panel = await cb.detail(anna.caseId, lena);
  const room = (await s.conversations.messages(panel.conversationId, { includeInternal: true })).map((m) => m.text);
  expect(room.some((t) => /^Jonas Albrecht \(.+\) took “.+” and joined the room\.$/.test(t))).toBe(true);
  expect(room).toContain(`The owner was asked to approve €${owner.approvalLimitEur + 140} for “${repair!.title}”.`);
  expect(panel.members.map((m) => m.name).sort()).toEqual(["Fixie", "Jonas Albrecht", "Lena Hartmann", "Sophie Wendt"]);
});
