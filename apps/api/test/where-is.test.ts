/**
 * Fixie's `where_is` and the guest's plan card. The tool locates everyone markers of the
 * stay's apartment and building only while the door code is given; a team-only one is never located,
 * only named, with an everyone alternative of its kind; nothing on the plan is "not marked", honestly.
 * The guest's card route serves only a marker Fixie sent in that conversation, in the window, everyone only, one marker.
 */
import { MikroOrmModule } from "@mikro-orm/nestjs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { Module, type INestApplication } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import * as C from "@stayfix/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { HTTP_GLOBALS } from "../src/app.module.js";
import { planCardOf } from "../src/chat/chat.service.js";
import { DomainModule } from "../src/domain/domain.module.js";
import { PlanMarkerSchema, ReservationSchema, UnitSchema } from "../src/entities/index.js";
import { AccessModule } from "../src/http/access.js";
import { FloorPlansController } from "../src/http/floor-plans.controller.js";
import config from "../src/mikro-orm.config.js";
import { FloorPlanViewService } from "../src/read/floor-plan.service.js";
import { ReadModule } from "../src/read/read.module.js";
import { signGuestToken } from "../src/domain/guest-token.js";
import { seedBase } from "../src/seed/base.js";
import { createTestOrm, services, testReservation, testUnit } from "./db.js";

let orm: MikroORM;
let app: INestApplication;
let base: string;
let view: FloorPlanViewService;
let agents: AgentsService;
let s: ReturnType<typeof services>;

const IN_HOUSE = "rsv-3eeb36b503f1"; // Anna Zielińska, Lindenhof Loft 31, in house now
const COMING = "rsv-ab1caa1e96cf"; // Hannah Fischer, Lindenhof Loft 31, arrives in a few days
const ELSEWHERE = "rsv-c3c3c18f9dec"; // Henrik Lund, Kanalblick Work and Stay, in house now
const NO_PLAN = "rsv-noplan000001";
const FUSE = "pmk-a80ad1790000";
const ROUTER = "pmk-a80ad1790001";
const BOILER = "pmk-a80ad1790004";
const WATER = "pmk-a80ad1790006";
const card = async (conversationId: string, reservationId: string, markerId: string) => {
  const { token } = signGuestToken({ conversationId, reservationId }, "session");
  const r = await fetch(`${base}/conversations/${conversationId}/plan-cards/${markerId}`, { headers: { "x-guest-token": token } });
  const text = await r.text();
  return { status: r.status, body: (text ? JSON.parse(text) : null) as any };
};
const scopeOf = async (reservationId: string) => ({ conversationId: (await s.conversations.findOrStart({ reservationId, channel: "app_chat" })).id, reservationId });

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const em = orm.em.fork();
  const elsewhere = await em.findOneOrFail(ReservationSchema, ELSEWHERE, { populate: ["unit"] });
  const u = elsewhere.unit;
  em.create(UnitSchema, testUnit("unt-noplan000001", 70, { pmsId: `${u.parent}.99`, parent: u.parent, name: "Unplanned Flat", building: u.building, owner: u.owner, city: u.city }));
  em.create(ReservationSchema, testReservation({ id: NO_PLAN, unit: "unt-noplan000001", guest: "Ida Plan", checkInAt: elsewhere.checkInAt, checkOutAt: elsewhere.checkOutAt }) as never);
  await em.flush();
  s = services(orm);
  view = new FloorPlanViewService(orm.em);
  agents = new AgentsService(s.cases, s.tickets, s.workflow, undefined, undefined, undefined, undefined, undefined, undefined, undefined, view);
  class TestApp {}
  Module({
    imports: [MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }), EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }), DomainModule, AccessModule, ReadModule],
    controllers: [FloorPlansController],
    providers: [...HTTP_GLOBALS],
  })(TestApp);
  const moduleRef = await Test.createTestingModule({ imports: [TestApp] }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
});
afterAll(async () => {
  await app?.close();
  await orm?.close();
});

describe("where_is", () => {
  it("finds the fuse box: the hallway, above the shoe cabinet, right of the front door, with its card", async () => {
    const r = await view.whereIs(IN_HOUSE, { kind: "fuse_box", words: "Wo ist der Sicherungskasten?" });
    expect(r).toMatchObject({ status: "found", name: "Fuse box", sentence: "In the hallway, above the shoe cabinet, right of the front door.", card: { type: "plan", markerId: FUSE } });
  });

  it("finds by the guest's words when no kind is given, and the building's bins for an apartment in it", async () => {
    expect(await view.whereIs(IN_HOUSE, { words: "where are the bins?" })).toMatchObject({ status: "found", name: "Bins", place: { floor: "Courtyard · Lindenhof", room: "Courtyard" } });
    expect(await view.whereIs(IN_HOUSE, { words: "the fritz box" })).toMatchObject({ status: "found", name: "Wi-Fi router" });
  });

  it("never locates a team-only marker: the building's main valve says only that it exists, with the apartment's valve instead", async () => {
    const r = await view.whereIs(IN_HOUSE, { kind: "water_main", words: "Where is the main water valve?" });
    expect(r.status).toBe("team_only");
    const t = r as Extract<C.WhereIsResult, { status: "team_only" }>;
    expect(t.kind).toBe("water_main");
    expect(t.alternative).toMatchObject({ name: "Water valve", sentence: "In the bathroom, under the washbasin, left of the WC." });
    expect(JSON.stringify(t)).not.toMatch(/Cellar|building management|\(building\)|pmk-650cdd7b0002/);
    // Keys and keyboxes: neither confirmed nor denied, by kind or by the team's own name, even with none on the plan.
    expect(await view.whereIs(IN_HOUSE, { kind: "spare_key", words: "spare key" })).toEqual({ status: "access" });
    expect(await view.whereIs(IN_HOUSE, { words: "Wo ist der Ersatzschlüssel?" })).toEqual({ status: "access" });
    expect(await view.whereIs(IN_HOUSE, { kind: "keybox", words: "keybox" })).toEqual({ status: "access" });
    expect(await view.whereIs(ELSEWHERE, { kind: "spare_key", words: "spare key" })).toEqual({ status: "access" });
  });

  it("says what is not on the plan, has no plan, or is outside the door code's window", async () => {
    expect(await view.whereIs(IN_HOUSE, { kind: "iron", words: "an iron" })).toEqual({ status: "not_marked", kind: "iron" });
    expect(await view.whereIs(NO_PLAN, { kind: "fuse_box", words: "fuse box" })).toEqual({ status: "no_plan" });
    expect((await view.whereIs(COMING, { kind: "fuse_box", words: "fuse box" })).status).toBe("not_now");
    const r = await orm.em.fork().findOneOrFail(ReservationSchema, IN_HOUSE);
    expect((await view.whereIs(IN_HOUSE, { kind: "fuse_box", words: "x" }, new Date(r.checkOutAt.getTime() + 60_000))).status).toBe("not_now");
  });

  it("the card a reply carries: the found marker, or the alternative to a team-only one; none otherwise", () => {
    const f = { name: "x", kind: "fuse_box" as const, note: "", place: { floor: "", room: null, anchor: null, landmark: null }, sentence: "", card: { type: "plan" as const, markerId: "m" } };
    expect(planCardOf({ status: "found", ...f })).toEqual({ type: "plan", markerId: "m" });
    expect(planCardOf({ status: "team_only", kind: "water_main", alternative: f })).toEqual({ type: "plan", markerId: "m" });
    expect(planCardOf({ status: "team_only", kind: "water_main", alternative: null })).toBeNull();
    expect(planCardOf({ status: "access" })).toBeNull();
    expect(planCardOf({ status: "not_marked", kind: "iron" })).toBeNull();
  });
});

describe("the concierge's where_is tool", () => {
  it("never says a team-only marker's own name, and never confirms a key or a keybox", async () => {
    const team = (await orm.em.fork().find(PlanMarkerSchema, { visibility: "team" })).flatMap((m) => [m.name, m.note, m.id]);
    expect(team.length).toBeGreaterThan(0);
    const scope = await scopeOf(IN_HOUSE);
    for (const q of ["Where is the spare key?", "Wo ist der Ersatzschlüssel?", "where's the keybox", "Where is the backup key box?", "Where is the main water valve (building)?", "where is the spare key in the hall"]) {
      const said = JSON.stringify(await agents.deps.concierge.whereIs(scope, { words: q }));
      for (const t of team) expect([q, said.includes(t)]).toEqual([q, false]);
      expect([q, /spare key|keybox (is|are)|the key is|ersatzschl/i.test(said)]).toEqual([q, false]);
    }
  });

  it("any key word in any language is a question about getting in", async () => {
    const scope = await scopeOf(IN_HOUSE);
    for (const q of ["Where is the key?", "wo ist der Schlüssel", "Wo ist der Ersatzschlüssel?", "Wo ist der Ersatz-Schlüssel?", "dov'è la chiave di riserva?", "Où est la clé de secours ?", "where is the car key?", "where's the lock box", "where is the key safe", "waar is de reservesleutel", "Wo ist der Schluessel?", "wo ist die Schluesselbox", "waar is het sleutelkastje?"]) {
      expect([q, await agents.deps.concierge.whereIs(scope, { words: q })]).toEqual([q, { status: "access" }]);
    }
    expect(C.asksForKey("Where is the keyboard?")).toBe(false);
    expect(C.asksForKey("¿Dónde está la llave de paso?")).toBe(false);
    expect(C.asksForKey("¿Dónde está la llave del agua?")).toBe(false);
    expect(await view.whereIs(IN_HOUSE, { words: "¿Dónde está la llave de paso?" })).toMatchObject({ status: "found", name: "Water valve" });
  });
});

describe("the guest's plan card", () => {
  const sendCard = async (reservationId: string, markerId: string) => {
    const { conversationId } = await scopeOf(reservationId);
    await s.conversations.post(conversationId, { role: "agent", text: "Here.", audience: "everyone", parts: [{ type: "plan", markerId }] }, { type: "agent", agentId: "concierge" });
    return { conversationId, reservationId };
  };

  it("serves the one marker Fixie sent, with its floor: no other marker, no underlay", async () => {
    const conv = await sendCard(IN_HOUSE, FUSE);
    const r = await card(conv.conversationId, conv.reservationId, FUSE);
    expect(r.status).toBe(200);
    const planCard = r.body as C.PlanCard;
    expect(planCard.marker).toEqual({ id: FUSE, kind: "fuse_box", name: "Fuse box", x: 5.12, y: 5.3, note: "Next to the entrance, white cover. Switches up = on.", photoId: null });
    expect(planCard.place.room).toBe("Hallway");
    expect(JSON.stringify(planCard)).not.toMatch(/Spare key|underlay|visibility|markers/);
  });

  it("a marker not sent in this conversation is missing; one made team only since is gone", async () => {
    const conv = await sendCard(IN_HOUSE, BOILER);
    expect((await card(conv.conversationId, conv.reservationId, ROUTER)).status).toBe(404);
    await orm.em.fork().nativeUpdate(PlanMarkerSchema, { id: BOILER }, { visibility: "team" });
    const gone = await card(conv.conversationId, conv.reservationId, BOILER);
    expect(gone.status).toBe(410);
    expect(gone.body.error.message).toBe("This plan is no longer available.");
    await orm.em.fork().nativeUpdate(PlanMarkerSchema, { id: BOILER }, { visibility: "everyone" });
  });

  it("outside the door code's window the card is gone, even when it was sent", async () => {
    const conv = await sendCard(COMING, FUSE);
    expect((await card(conv.conversationId, conv.reservationId, FUSE)).status).toBe(410);
  });

  it("a card of another apartment's marker, sent by mistake, is gone for this stay", async () => {
    const conv = await sendCard(ELSEWHERE, FUSE);
    expect((await card(conv.conversationId, conv.reservationId, FUSE)).status).toBe(410);
  });
});
