import type { MikroORM } from "@mikro-orm/postgresql";
import type { MessageEvent } from "@nestjs/common";
import { FixieActivity, GuestStreamEvent, type DomainEvent } from "@stayfix/contracts";
import type { Request } from "express";
import type { Subscription } from "rxjs";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { AssistantService } from "../src/assistant/assistant.service.js";
import { FIXIE_ACTIVITY } from "../src/assistant/fixie-activity.js";
import { EventSchema, ManagerSchema, ReservationSchema, TeamSchema, UnitSchema } from "../src/entities/index.js";
import { AccessService } from "../src/http/access.js";
import { whoHandles, whoWorks } from "../src/learning/playbooks.service.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { StreamController } from "../src/stream/stream.controller.js";
import { StreamService } from "../src/stream/stream.service.js";
import { createTeam, createTestOrm, resetDb, services, settle, legacyReservation } from "./db.js";
import { scriptedModel } from "./mock-model.js";
import { StreamRefsService } from "../src/stream/stream-refs.js";

/**
 * While Fixie reads and writes its answer to a team-only "@Fixie", the staff stream
 * says so (a transient signal, nothing stored); the guest's stream never carries any of it.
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

function setup(model?: ReturnType<typeof scriptedModel>["model"]) {
  const s = services(orm);
  const board = new JobViewService(orm.em, s.conversations);
  const apartments = new ApartmentsService(orm.em, board, new CaseViewService(orm.em, noDocuments));
  const access = new AccessService(orm.em);
  const assistant = new AssistantService(new AgentsService(s.cases, s.tickets, s.workflow, model, board, apartments), board, new RoomFactsService(orm.em, s.conversations, board), apartments, s.conversations, access, undefined, s.emitter);
  const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
  const said: FixieActivity[] = [];
  s.emitter.on(FIXIE_ACTIVITY, (a: FixieActivity) => said.push(FixieActivity.parse(a)));
  return { s, assistant, streams, access, said };
}

/** A console's EventSource: it sends no headers, the person is in `?staff=`. */
const asStaff = (id: string) => ({ method: "GET", header: () => undefined, query: { staff: id } }) as unknown as Request;

/** Posts a team-only line and hands its event to Fixie, as the event bus does. */
async function teamNote(t: ReturnType<typeof setup>, conversationId: string, text: string) {
  const m = await t.s.conversations.post(conversationId, { role: "staff", text, audience: "team" }, lena);
  await t.assistant.onMessage(t.s.published.findLast((e) => e.type === "message.received" && e.messageId === m.id)!);
  return m;
}

it("says Fixie is thinking from the question until its answer, to staff only, and stores nothing of it", async () => {
  const t = setup(scriptedModel([{ text: "Two things are open:\n- **SF-101** waits for Tom\n- the boiler part is ordered" }]).model);
  const conv = await t.s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await t.s.conversations.post(conv.id, { role: "guest", text: "No hot water", audience: "everyone" }, { type: "guest" });
  await settle(50);

  // What each side hears from here on: the guest's own stream, and the staff's.
  const guest: GuestStreamEvent[] = [];
  const subs: Subscription[] = [t.streams.guest$(conv.id).subscribe((e) => guest.push(e))];
  const staff: FixieActivity[] = [];
  subs.push(t.streams.fixieActivity$().subscribe((a) => staff.push(a)));
  const eventsBefore = await orm.em.fork().count(EventSchema);

  // A team note without the mention: Fixie is not asked, nothing is said.
  await teamNote(t, conv.id, "Looking into it");
  expect(t.said).toEqual([]);

  const asked = await teamNote(t, conv.id, "@Fixie what is open here?");
  await settle(100);
  subs.forEach((x) => x.unsubscribe());

  // Thinking as soon as Fixie has the question, answered once its answer is in the room.
  expect(staff.map((a) => [a.state, a.conversationId, a.messageId])).toEqual([
    ["thinking", conv.id, asked.id],
    ["answered", conv.id, asked.id],
  ]);
  const all = await t.s.conversations.messages(conv.id, { includeInternal: true });
  expect(all.at(-1)).toMatchObject({ role: "agent", audience: "team", author: { id: "fixie" } });
  // "answered" names the answer itself: Fixie writes other team-only lines in a room, and they are not it.
  expect(staff[0]!.answerId).toBeUndefined();
  expect(staff[1]!.answerId).toBe(all.at(-1)!.id);
  // The answer was stored before "answered" went out: whoever hears it finds the answer in the room.
  expect(Date.parse(all.at(-1)!.createdAt)).toBeLessThanOrEqual(Date.parse(staff[1]!.at));

  // The guest heard no message (all of it is team-only) and nothing about Fixie: only that the room's
  // people changed, which names nobody (Fixie joining is never shown to the guest).
  expect(guest.every((e) => GuestStreamEvent.safeParse(e).success)).toBe(true);
  expect(guest.filter((e) => e.type !== "presence")).toEqual([]);
  expect(guest.flatMap((e) => (e.type === "presence" ? [...e.presence.people, ...(e.presence.asked ?? [])] : []))).toEqual([]);
  expect(JSON.stringify(guest)).not.toMatch(/thinking|answered|fixie/i);
  // Nothing of it is a domain event: what was stored meanwhile is the three team-only lines and who
  // came into the room, nothing else.
  const stored = (await orm.em.fork().find(EventSchema, {}, { orderBy: { at: "asc" } })).slice(eventsBefore).map((e) => e.type);
  expect(stored.filter((type) => type === "message.received")).toHaveLength(3);
  expect(stored.filter((type) => type !== "message.received" && type !== "conversation.members_changed")).toEqual([]);
  expect(t.s.published.some((e: DomainEvent) => /fixie\.activity/.test(e.type))).toBe(false);
});

it("says when no answer will come, and without a model that the canned line is the answer", async () => {
  // A model that fails: thinking, then failed; nothing is added to the room.
  const broken = setup(scriptedModel([{ fail: "the model is down" }]).model);
  const conv = await broken.s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const asked = await teamNote(broken, conv.id, "@fixie anything open?");
  expect(broken.said.map((a) => [a.state, a.messageId])).toEqual([
    ["thinking", asked.id],
    ["failed", asked.id],
  ]);
  expect((await broken.s.conversations.messages(conv.id, { includeInternal: true })).map((m) => m.role)).toEqual(["staff"]);

  // No model on this server: Fixie says so in the room, and that is its answer.
  const none = setup(undefined);
  const again = await teamNote(none, conv.id, "@Fixie anything open?");
  expect(none.said.map((a) => [a.state, a.messageId])).toEqual([
    ["thinking", again.id],
    ["answered", again.id],
  ]);
  expect((await none.s.conversations.messages(conv.id, { includeInternal: true })).at(-1)?.text).toContain("without the AI model");
});

it("the console's stream carries it as the event `fixie`; a partner's person hears only their own rooms; the guest's stream never", async () => {
  // A partner's apartment with its own person, beside Arbio's.
  const em = orm.em.fork();
  em.assign(await em.findOneOrFail(ManagerSchema, "m_partner"), { name: "Partner Homes" });
  const u2 = await em.findOneOrFail(UnitSchema, "u2");
  u2.manager = em.getReference(ManagerSchema, "m_partner");
  await createTeam(em, { manager: "m_partner", id: "t_partner", kind: "property_management", name: "Partner maintenance", city: "Berlin", people: [{ id: "pat", name: "Pat Partner" }] });
  em.create(ReservationSchema, legacyReservation({
    id: "r2",
    code: "R-2",
    unit: "u2",
    guest: { name: "Other Guest", email: "r2@example.com", language: "en" },
    checkIn: new Date(Date.now() - 86_400_000),
    checkOut: new Date(Date.now() + 86_400_000),
    guests: 1,
    channel: "direct",
    status: "in_house",
    purpose: "leisure",
  }));
  await em.flush();

  const t = setup(undefined);
  const arbio = await t.s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const partner = await t.s.conversations.findOrStart({ reservationId: "r2", channel: "app_chat" });
  expect(await t.access.partnerOf("pat")).toEqual(["m_partner"]);

  const controller = new StreamController(t.streams, t.access, new StreamRefsService(orm.em));
  const heard = { lena: [] as MessageEvent[], pat: [] as MessageEvent[], guest: [] as MessageEvent[] };
  const subs: Subscription[] = [
    (await controller.ops(asStaff("lena"))).subscribe((e) => heard.lena.push(e)),
    (await controller.ops(asStaff("pat"))).subscribe((e) => heard.pat.push(e)),
    (await controller.conversation(arbio.id, "guest")).subscribe((e) => heard.guest.push(e)),
  ];

  await teamNote(t, arbio.id, "@Fixie what is open?");
  await teamNote(t, partner.id, "@Fixie what is open?");
  await settle(150);
  subs.forEach((x) => x.unsubscribe());

  const fixie = (events: MessageEvent[]) => events.filter((e) => e.type === "fixie").map((e) => [(e.data as FixieActivity).conversationId, (e.data as FixieActivity).state]);
  // Arbio's person: both rooms, as a named SSE event (never mixed into the domain events).
  expect(fixie(heard.lena)).toEqual([
    [arbio.id, "thinking"],
    [arbio.id, "answered"],
    [partner.id, "thinking"],
    [partner.id, "answered"],
  ]);
  for (const e of heard.lena.filter((x) => x.type === "fixie")) expect(FixieActivity.safeParse(e.data).success).toBe(true);
  expect(heard.lena.filter((e) => e.type !== "fixie").every((e) => (e.data as { type?: string }).type === "event")).toBe(true);
  // The partner's person: only their own room.
  expect(fixie(heard.pat)).toEqual([
    [partner.id, "thinking"],
    [partner.id, "answered"],
  ]);
  // The guest of that room: every event is one of the guest's own kinds, none is named, none says a word of it.
  for (const e of heard.guest) {
    expect(e.type).toBeUndefined();
    expect(GuestStreamEvent.safeParse(e.data).success).toBe(true);
  }
  expect(heard.guest.filter((e) => (e.data as GuestStreamEvent).type === "message")).toEqual([]);
  expect(JSON.stringify(heard.guest)).not.toMatch(/thinking|answered|fixie/i);
});

it("a playbook says who takes the work and who follows up as two facts, the same as its one sentence", async () => {
  const { playbooks } = await import("@stayfix/playbook");
  for (const p of playbooks) {
    const { handledBy, followUps } = whoHandles(p);
    const sentence = whoWorks(p);
    // The sentence starts with who takes it (or says nobody does), and names every follow-up's team and condition.
    if (handledBy === "Fixie and the guest") expect(sentence.startsWith("Fixie and the guest, no team.")).toBe(true);
    else expect(sentence.startsWith(`${handledBy}.`)).toBe(true);
    for (const f of followUps) {
      const [team, when] = f.split(", when ");
      expect(sentence).toContain(`${team} follows up when ${when}.`);
    }
    expect(followUps.length).toBe((sentence.match(/ follows up when /g) ?? []).length);
  }
  const hotWater = playbooks.find((p) => p.id === "no_hot_water")!;
  expect(whoHandles(hotWater)).toEqual({ handledBy: "Property Management", followUps: ["Property Management, when next guest arrives within 48h"] });
});
