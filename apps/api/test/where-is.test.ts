/**
 * Fixie's `where_is` and the guest's plan card. The tool locates everyone markers of the
 * stay's apartment and building only while the door code is given; a team-only one is never located,
 * only named, with an everyone alternative of its kind; nothing on the plan is "not marked", honestly.
 * The rules concierge answers "where is …" in one sentence and sends the card. The guest's card route
 * serves only a marker Fixie sent in that conversation, in the window, everyone only, one marker.
 */
import { MikroOrmModule } from "@mikro-orm/nestjs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { Module, type INestApplication } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { scriptedTurn } from "@stayfix/agents";
import * as C from "@stayfix/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { HTTP_GLOBALS } from "../src/app.module.js";
import { planCardOf } from "../src/chat/chat.service.js";
import { DomainModule } from "../src/domain/domain.module.js";
import { DocumentsModule } from "../src/documents/documents.module.js";
import { PlanMarkerSchema, ReservationSchema } from "../src/entities/index.js";
import { AccessModule } from "../src/http/access.js";
import { FloorPlansController } from "../src/http/floor-plans.controller.js";
import config from "../src/mikro-orm.config.js";
import { FloorPlanViewService } from "../src/read/floor-plan.service.js";
import { ReadModule } from "../src/read/read.module.js";
import { seedBase } from "../src/seed/base.js";
import { createTestOrm, services } from "./db.js";

let orm: MikroORM;
let app: INestApplication;
let base: string;
let view: FloorPlanViewService;
let agents: AgentsService;
let s: ReturnType<typeof services>;

const IN_HOUSE = "r_240120"; // James Haddad, BER-KRZ-101, in house now
const COMING = "r_240121"; // Anna Patel, BER-KRZ-101, arrives in a few days
const get = async (path: string) => {
  const r = await fetch(`${base}${path}`);
  const text = await r.text();
  return { status: r.status, body: (text ? JSON.parse(text) : null) as any };
};
const scopeOf = async (reservationId: string) => ({ conversationId: (await s.conversations.findOrStart({ reservationId, channel: "app_chat" })).id, reservationId });

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  s = services(orm);
  view = new FloorPlanViewService(orm.em);
  agents = new AgentsService(s.cases, s.tickets, s.workflow, undefined, undefined, undefined, undefined, undefined, undefined, undefined, view);
  class TestApp {}
  Module({
    imports: [MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }), EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }), DomainModule, AccessModule, ReadModule, DocumentsModule],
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
  it("finds the fuse box: the hallway, above the shoe cabinet, left of the front door, with its card", async () => {
    const r = await view.whereIs(IN_HOUSE, { kind: "fuse_box", words: "Wo ist der Sicherungskasten?" });
    expect(r).toMatchObject({ status: "found", name: "Fuse box", sentence: "In the hallway, above the shoe cabinet, right of the front door.", card: { type: "plan", markerId: "mk_101_fuse" } });
  });

  it("finds by the guest's words when no kind is given, and the building's bins for an apartment in it", async () => {
    expect(await view.whereIs(IN_HOUSE, { words: "where are the bins?" })).toMatchObject({ status: "found", name: "Bins", place: { floor: "Courtyard · building", room: "Courtyard" } });
    expect(await view.whereIs("r_240120", { words: "the fritz box" })).toMatchObject({ status: "found", name: "Wi-Fi router" });
  });

  it("never locates a team-only marker: the building's main valve says only that it exists, with the apartment's valve instead", async () => {
    const r = await view.whereIs(IN_HOUSE, { kind: "water_main", words: "Where is the main water valve?" });
    expect(r.status).toBe("team_only");
    const t = r as Extract<C.WhereIsResult, { status: "team_only" }>;
    expect(t.kind).toBe("water_main");
    expect(t.alternative).toMatchObject({ name: "Water valve", sentence: "In the bathroom, under the washbasin, left of the WC." });
    expect(JSON.stringify(t)).not.toMatch(/Cellar|caretaker|\(building\)|mk_kreuz_main/);
    // Keys and keyboxes: neither confirmed nor denied, by kind or by the team's own name, even with none on the plan.
    expect(await view.whereIs(IN_HOUSE, { kind: "spare_key", words: "spare key" })).toEqual({ status: "access" });
    expect(await view.whereIs(IN_HOUSE, { words: "Wo ist der Ersatzschlüssel?" })).toEqual({ status: "access" });
    expect(await view.whereIs(IN_HOUSE, { kind: "keybox", words: "keybox" })).toEqual({ status: "access" });
    const elsewhere = await orm.em.fork().findOneOrFail(ReservationSchema, { unit: { code: "BER-MIT-101" }, status: "in_house" }, { fields: ["id"] });
    expect(await view.whereIs(elsewhere.id, { kind: "spare_key", words: "spare key" })).toEqual({ status: "access" });
  });

  it("says what is not on the plan, has no plan, or is outside the door code's window", async () => {
    expect(await view.whereIs(IN_HOUSE, { kind: "iron", words: "an iron" })).toEqual({ status: "not_marked", kind: "iron" });
    const elsewhere = await orm.em.fork().findOneOrFail(ReservationSchema, { unit: { code: "BER-MIT-101" }, status: "in_house" }, { fields: ["id"] });
    expect(await view.whereIs(elsewhere.id, { kind: "fuse_box", words: "fuse box" })).toEqual({ status: "no_plan" });
    expect((await view.whereIs(COMING, { kind: "fuse_box", words: "fuse box" })).status).toBe("not_now");
    const r = await orm.em.fork().findOneOrFail(ReservationSchema, IN_HOUSE);
    expect((await view.whereIs(IN_HOUSE, { kind: "fuse_box", words: "x" }, new Date(r.checkOut.getTime() + 60_000))).status).toBe("not_now");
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

describe("the rules concierge", () => {
  it("answers 'wo ist der Sicherungskasten?' in one sentence and sends the card", async () => {
    const turn = await scriptedTurn(agents.deps.concierge, await scopeOf(IN_HOUSE), "Wo ist der Sicherungskasten?");
    expect(turn.reply).toBe("The fuse box is in the hallway, above the shoe cabinet, right of the front door. White cover at head height. Switches up = on.");
    expect(turn.parts).toEqual([{ type: "plan", markerId: "mk_101_fuse" }]);
  });

  it("says honestly what is not on the plan, and never where a team-only thing is", async () => {
    const scope = await scopeOf(IN_HOUSE);
    const iron = await scriptedTurn(agents.deps.concierge, scope, "Where can I find an iron?");
    expect(iron.reply).toBe("The iron isn't on this apartment's plan, so I can't tell you where it is.");
    expect(iron.parts).toBeUndefined();
    const valve = await scriptedTurn(agents.deps.concierge, scope, "Where is the main water valve?");
    expect(valve.reply).toMatch(/^The main water valve is somewhere only our team can open\. The water valve is in the bathroom, under the washbasin/);
    expect(valve.reply).not.toMatch(/cellar|caretaker/i);
    expect(valve.parts).toEqual([{ type: "plan", markerId: "mk_101_water" }]);
  });

  it("says a plural as one ('The bins are in the courtyard.'), never 'next to the bins'", async () => {
    const turn = await scriptedTurn(agents.deps.concierge, await scopeOf(IN_HOUSE), "where are the bins");
    expect(turn.reply).toBe("The bins are in the courtyard. Yellow is for packaging, brown for food, grey for the rest.");
  });

  it("never says a team-only marker's own name, and never confirms a key or a keybox, in any reply or tool result", async () => {
    const team = (await orm.em.fork().find(PlanMarkerSchema, { visibility: "team" })).flatMap((m) => [m.name, m.note, m.id]);
    expect(team.length).toBeGreaterThan(0);
    const scope = await scopeOf(IN_HOUSE);
    for (const q of ["Where is the spare key?", "Wo ist der Ersatzschlüssel?", "where's the keybox", "Where is the radiator bleed key?", "Where is the main water valve (building)?", "where is the spare key in the hall"]) {
      const turn = await scriptedTurn(agents.deps.concierge, scope, q);
      const tool = await agents.deps.concierge.whereIs(scope, { words: q });
      for (const said of [turn.reply, JSON.stringify(tool)]) {
        for (const t of team) expect([q, said.includes(t)]).toEqual([q, false]);
        expect([q, /spare key|keybox (is|are)|the key is|ersatzschl/i.test(said)]).toEqual([q, false]);
      }
    }
    const key = await scriptedTurn(agents.deps.concierge, scope, "Where is the spare key?");
    expect(key.reply).toBe("I can't help with keys from here. If you can't get in, or you are locked out, tell me what is happening and I'll get a colleague for you.");
    expect(key.parts).toBeUndefined();
  });

  it("any key word in any language is a question about getting in: never 'not on the plan'", async () => {
    const scope = await scopeOf(IN_HOUSE);
    for (const q of ["Where is the key?", "wo ist der Schlüssel", "Wo ist der Ersatzschlüssel?", "Wo ist der Ersatz-Schlüssel?", "dov'è la chiave di riserva?", "Où est la clé de secours ?", "where is the car key?", "where's the lock box", "where is the key safe", "waar is de reservesleutel", "Wo ist der Schluessel?", "wo ist die Schluesselbox", "waar is het sleutelkastje?"]) {
      const tool = await agents.deps.concierge.whereIs(scope, { words: q });
      expect([q, tool]).toEqual([q, { status: "access" }]);
      const turn = await scriptedTurn(agents.deps.concierge, scope, q);
      expect([q, /isn't on this apartment's plan|not_marked/.test(turn.reply)]).toEqual([q, false]);
      // Either the access line, or (a lock-out in the words) the lock-out playbook's own answer; never a place.
      expect([q, turn.reply.startsWith("I can't help with keys from here.") || !/\b(is|are) (in|under|on|above|next to) the\b/.test(turn.reply)]).toEqual([q, true]);
      expect(turn.parts).toBeUndefined();
    }
    expect(C.asksForKey("Where is the keyboard?")).toBe(false);
    expect(C.asksForKey("¿Dónde está la llave de paso?")).toBe(false);
    expect(C.asksForKey("¿Dónde está la llave del agua?")).toBe(false);
    expect(await view.whereIs(IN_HOUSE, { words: "¿Dónde está la llave de paso?" })).toMatchObject({ status: "found", name: "Water valve" });
  });

  it("before the stay: no card, only when it can show it", async () => {
    const turn = await scriptedTurn(agents.deps.concierge, await scopeOf(COMING), "Where are the bins?");
    expect(turn.reply).toMatch(/^I can show you where things are in the apartment from /);
    expect(turn.parts).toBeUndefined();
  });
});

describe("the guest's plan card", () => {
  const sendCard = async (reservationId: string, markerId: string) => {
    const { conversationId } = await scopeOf(reservationId);
    await s.conversations.post(conversationId, { role: "agent", text: "Here.", audience: "everyone", parts: [{ type: "plan", markerId }] }, { type: "agent", agentId: "concierge" });
    return conversationId;
  };

  it("serves the one marker Fixie sent, with its floor: no other marker, no underlay", async () => {
    const conv = await sendCard(IN_HOUSE, "mk_101_fuse");
    const r = await get(`/conversations/${conv}/plan-cards/mk_101_fuse`);
    expect(r.status).toBe(200);
    const card = r.body as C.PlanCard;
    expect(card.marker).toEqual({ id: "mk_101_fuse", kind: "fuse_box", name: "Fuse box", x: 5.12, y: 5.3, note: "White cover at head height. Switches up = on.", photoId: null });
    expect(card.place.room).toBe("Hallway");
    expect(JSON.stringify(card)).not.toMatch(/Spare key|underlay|visibility|markers/);
  });

  it("a marker not sent in this conversation is missing; one made team only since is gone", async () => {
    const conv = await sendCard(IN_HOUSE, "mk_101_boiler");
    expect((await get(`/conversations/${conv}/plan-cards/mk_101_router`)).status).toBe(404);
    await orm.em.fork().nativeUpdate(PlanMarkerSchema, { id: "mk_101_boiler" }, { visibility: "team" });
    const gone = await get(`/conversations/${conv}/plan-cards/mk_101_boiler`);
    expect(gone.status).toBe(410);
    expect(gone.body.error.message).toBe("This plan is no longer available.");
    await orm.em.fork().nativeUpdate(PlanMarkerSchema, { id: "mk_101_boiler" }, { visibility: "everyone" });
  });

  it("outside the door code's window the card is gone, even when it was sent", async () => {
    const conv = await sendCard(COMING, "mk_101_fuse");
    expect((await get(`/conversations/${conv}/plan-cards/mk_101_fuse`)).status).toBe(410);
  });

  it("a card of another apartment's marker, sent by mistake, is gone for this stay", async () => {
    const elsewhere = await orm.em.fork().findOneOrFail(ReservationSchema, { unit: { code: "BER-MIT-101" }, status: "in_house" }, { fields: ["id"] });
    const conv = await sendCard(elsewhere.id, "mk_101_fuse");
    expect((await get(`/conversations/${conv}/plan-cards/mk_101_fuse`)).status).toBe(410);
  });
});
