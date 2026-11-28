/**
 * Floor plans and markers, over http on the demo seed. The team reads an apartment's floors
 * (its own and its building's) with every marker; rooms are worked out from the walls on every save; no
 * text on the plan carries a code; spare keys and keyboxes are team only; a stale save answers 409; the
 * owner reads the plan read-only with everyone markers only; a partner's person (Katrin) gets 404 on every
 * route of an Arbio apartment, and works on their own. Changes emit `unit.changed`, never a code.
 */
import { MikroOrmModule } from "@mikro-orm/nestjs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { Module, type INestApplication } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import type * as C from "@stayfix/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HTTP_GLOBALS } from "../src/app.module.js";
import { currentSecret, setSecret } from "../src/domain/access-codes.js";
import { FloorPlansService } from "../src/domain/floor-plans.service.js";
import { floorPlanProblems } from "../src/seed/base.js";
import { DocumentsModule } from "../src/documents/documents.module.js";
import { DomainModule } from "../src/domain/domain.module.js";
import { AttachmentSchema, CaseSchema, EventSchema, FloorPlanSchema, PlanMarkerSchema, UnitSchema } from "../src/entities/index.js";
import { AccessModule } from "../src/http/access.js";
import { AttachmentsController } from "../src/http/attachments.controller.js";
import { FloorPlansController } from "../src/http/floor-plans.controller.js";
import config from "../src/mikro-orm.config.js";
import { ReadModule } from "../src/read/read.module.js";
import { seedBase } from "../src/seed/base.js";
import { seedDemo } from "../src/seed/demo.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTestOrm, services } from "./db.js";

const KATRIN = { "x-staff-id": "katrin", "x-staff-name": "Katrin Huber" };
const JONAS = { "x-staff-id": "jonas", "x-staff-name": "Jonas Becker" };
const KAISER = { "x-owner-id": "o_kaiser", "x-owner-name": "Kaiser Immobilien" };
const BRANDT = { "x-owner-id": "o_brandt", "x-owner-name": "Brandt" };
const NO_CODES = "Codes don't go on the plan. They come from the stay.";
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

let orm: MikroORM;
let app: INestApplication;
let base: string;

const call = async (method: string, path: string, who: Record<string, string>, body?: unknown) => {
  const r = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", ...who }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: r.status, body: json as any };
};
const get = (path: string, who: Record<string, string>) => call("GET", path, who);
const plan = async (code = "BER-KRZ-101", who = JONAS) => (await get(`/apartments/${code}/plan`, who)).body as C.FloorPlanView;
const floorOf = async (id = "fp_ber_krz_101") => (await plan()).floors.find((f) => f.id === id)!;
const eventsSince = async (since: Date) => (await orm.em.fork().find(EventSchema, { at: { $gt: since } }, { orderBy: { at: "asc" } })).map((e) => e.payload as C.DomainEvent);

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const s = services(orm);
  const done = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle: done });
  class TestApp {}
  Module({
    imports: [MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }), EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }), DomainModule, AccessModule, ReadModule, DocumentsModule],
    controllers: [FloorPlansController, AttachmentsController],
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

describe("the team's plan", () => {
  it("the apartment's own floor, then its building's courtyard, every marker; rooms found from the walls", async () => {
    const p = await plan();
    expect(p.code).toBe("BER-KRZ-101");
    expect(p.floors.map((f) => [f.name, f.scope])).toEqual([
      ["Apartment · 1st floor", "unit"],
      ["Courtyard · building", "building"],
    ]);
    const apt = p.floors[0]!;
    expect(apt.shapes.rooms.map((r) => [r.name, r.area])).toEqual([
      ["Living + kitchen", 15.4],
      ["Bedroom 1", 15.4],
      ["Bathroom", 7.2],
      ["Hallway", 5.9],
      ["Bedroom 2", 8.5],
    ]);
    expect(apt.shapes.rooms.every((r) => (r.polygon?.length ?? 0) >= 4)).toBe(true);
    expect(apt.markers.map((m) => m.name)).toContain("Fuse box");
    expect(apt.markers.filter((m) => m.visibility === "team").map((m) => m.kind).sort()).toEqual(["heating", "spare_key"]);
    expect(p.floors[1]!.markers.map((m) => [m.name, m.visibility])).toContainEqual(["Main water valve (building)", "team"]);
  });

  it("another apartment of the same building shows the same courtyard; one elsewhere has no plan", async () => {
    expect((await plan("BER-KRZ-203")).floors.map((f) => f.id)).toEqual(["fp_ber_kreuz_yard"]);
    expect((await plan("BER-MIT-101")).floors).toEqual([]);
  });

  it("the editor's read has each floor's underlay; the team's has none; the case's plan is its apartment's", async () => {
    const edit = (await get("/apartments/BER-KRZ-101/plan/edit", JONAS)).body as C.FloorPlanEditView;
    expect(edit.floors.map((f) => f.underlay)).toEqual([null, null]);
    expect(JSON.stringify(await plan())).not.toContain("underlay");
    const c = await orm.em.fork().findOneOrFail(CaseSchema, { unit: { code: "BER-KRZ-101" } }, { fields: ["id"] });
    expect(((await get(`/cases/${c.id}/plan`, JONAS)).body as C.FloorPlanView).floors.length).toBe(2);
  });
});

describe("saving a drawing", () => {
  it("rooms are worked out here, whatever the editor sent; a gap opens the room; anchors on furniture that is gone drop", async () => {
    const f = await floorOf();
    const shapes: C.FloorShapes = structuredClone(f.shapes);
    // The client's own polygons and areas are ignored.
    shapes.rooms = shapes.rooms.map((r) => ({ ...r, polygon: [[0, 0], [1, 0], [1, 1]], area: 999 }));
    // The wall between the hallway and bedroom 2 goes: one area, named by the first label inside it.
    shapes.walls = shapes.walls.filter((w) => w.id !== "w4");
    shapes.openings = shapes.openings.filter((o) => o.wall !== "w4");
    // The shoe cabinet goes: the fuse box keeps its place, without it.
    shapes.furniture = shapes.furniture.filter((x) => x.id !== "f_shoe");
    const r = await call("PUT", `/floors/${f.id}/shapes`, JONAS, { shapes, updatedAt: f.updatedAt });
    expect(r.status).toBe(200);
    const saved = r.body as C.PlanFloor;
    expect(saved.shapes.rooms.find((x) => x.name === "Hallway")!.area).toBeGreaterThan(14);
    expect(saved.shapes.rooms.find((x) => x.name === "Bedroom 1")!.area).toBe(15.4);
    expect(saved.markers.find((m) => m.kind === "fuse_box")!.anchor).toBeNull();
    // The old read is stale now: 409, and nothing changes.
    const stale = await call("PUT", `/floors/${f.id}/shapes`, JONAS, { shapes: f.shapes, updatedAt: f.updatedAt });
    expect(stale.status).toBe(409);
    expect(stale.body.error.message).toMatch(/Someone else changed this plan/);
    // Put it back, so the rest reads the seed's drawing.
    const back = await call("PUT", `/floors/${f.id}/shapes`, JONAS, { shapes: f.shapes, updatedAt: saved.updatedAt });
    expect(back.status).toBe(200);
    await call("PATCH", `/markers/mk_101_fuse`, JONAS, { anchor: { furnitureId: "f_shoe", rel: "above" } });
    expect((await floorOf()).shapes.rooms.find((x) => x.name === "Hallway")!.area).toBe(5.9);
  });

  it("refuses an opening on a missing wall, a window on an inner wall, two entrances", async () => {
    const f = await floorOf();
    const bad = (mut: (s: C.FloorShapes) => void) => {
      const s = structuredClone(f.shapes);
      mut(s);
      return call("PUT", `/floors/${f.id}/shapes`, JONAS, { shapes: s, updatedAt: f.updatedAt });
    };
    expect((await bad((s) => s.openings.push({ id: "x", type: "door", wall: "nope", at: 0, len: 0.8 }))).status).toBe(400);
    expect((await bad((s) => s.openings.push({ id: "x", type: "window", wall: "w2", at: 6, len: 1 }))).body.error.message).toBe("A window sits on an outer wall");
    expect((await bad((s) => s.openings.push({ id: "x", type: "door", wall: "w_n", at: 4, len: 0.8, entrance: true }))).body.error.message).toBe("A floor has one entrance");
  });
});

describe("no code is ever written on the plan", () => {
  it("a marker's note, name or alias with the door code or 4–8 digits is refused, and nothing is stored", async () => {
    const door = (await currentSecret(orm.em.fork(), "u_ber_krz_101", "door"))!;
    expect(door).toBeTruthy();
    for (const body of [{ note: `The code is ${door}` }, { note: "Try 4821 first" }, { name: `Box ${door}` }, { aliases: [`k${door}`] }]) {
      const r = await call("PATCH", "/markers/mk_101_fuse", JONAS, body);
      expect(r.status).toBe(400);
      expect(r.body.error.message).toBe(NO_CODES);
    }
    expect((await orm.em.fork().findOneOrFail(PlanMarkerSchema, "mk_101_fuse")).note).toBe("White cover at head height. Switches up = on.");
  });

  it("a door code the apartment had before is refused too", async () => {
    const em = orm.em.fork();
    const old = (await currentSecret(em, "u_ber_krz_101", "door"))!;
    await setSecret(em, { unitId: "u_ber_krz_101", which: "door", secret: "Kx9-new", by: "test" });
    await em.flush();
    const r = await call("PATCH", "/markers/mk_101_ext", JONAS, { note: `Old code ${old.split("").join(" ")}` });
    expect(r.status).toBe(400);
    expect((await call("PATCH", "/markers/mk_101_ext", JONAS, { note: "Behind Kx9-new" })).status).toBe(400);
  });

  it("the seed's plans pass the same rules: a keybox for everyone or a code in a note is a seed problem", () => {
    const units = [{ id: "u1", buildingId: "b1", access: { code: "482915" }, wifi: { password: "pw-long-1" } }];
    const floor = (markers: object[]) => [{ id: "f1", unitId: "u1", buildingId: null, shapes: { rooms: [], furniture: [], openings: [] }, markers: markers as never }];
    expect(floorPlanProblems(floor([{ id: "m1", kind: "fuse_box", name: "Fuse box", note: "White cover", aliases: [] }]), units)).toEqual([]);
    expect(floorPlanProblems(floor([{ id: "m2", kind: "keybox", name: "Keybox", note: "", aliases: [], visibility: "everyone" }]), units)).toEqual(["marker m2: a keybox is team only"]);
    expect(floorPlanProblems(floor([{ id: "m3", kind: "router", name: "Router", note: "Password pw-long-1", aliases: [] }]), units)).toEqual(['marker m3: "Password pw-long-1" carries a code']);
  });

  it("a furniture or room name with the Wi-Fi password is refused; a building floor checks every apartment's codes", async () => {
    const wifi = (await currentSecret(orm.em.fork(), "u_ber_krz_204", "wifi"))!;
    const f = (await plan()).floors[1]!;
    const s = structuredClone(f.shapes);
    s.rooms[0]!.name = `Courtyard ${wifi}`;
    const r = await call("PUT", `/floors/${f.id}/shapes`, JONAS, { shapes: s, updatedAt: f.updatedAt });
    expect(r.status).toBe(400);
    expect(r.body.error.message).toBe(NO_CODES);
  });
});

describe("markers", () => {
  it("spare keys and keyboxes are always team only: asking for everyone is refused, the default is team", async () => {
    const r = await call("PATCH", "/markers/mk_101_key", JONAS, { visibility: "everyone" });
    expect(r.status).toBe(400);
    const box = await call("POST", "/floors/fp_ber_krz_101/markers", JONAS, { kind: "keybox", name: "Keybox", x: 3.2, y: 5.5 });
    expect(box.status).toBe(201);
    expect((box.body as C.PlanMarker).visibility).toBe("team");
    expect((await call("DELETE", `/markers/${box.body.id}`, JONAS)).status).toBe(204);
  });

  it("refuses an anchor on furniture that is not on the floor and a place outside the plan", async () => {
    expect((await call("POST", "/floors/fp_ber_krz_101/markers", JONAS, { kind: "iron", name: "Iron", x: 5, y: 1, anchor: { furnitureId: "f_bins", rel: "in" } })).status).toBe(400);
    expect((await call("POST", "/floors/fp_ber_krz_101/markers", JONAS, { kind: "iron", name: "Iron", x: 50, y: 1 })).status).toBe(400);
  });

  it("a photo and an underlay are the team's: served on their own routes, never by /attachments/:id", async () => {
    const m = await call("PUT", "/markers/mk_101_fuse/photo", JONAS, { dataUrl: PNG });
    expect(m.status).toBe(200);
    const photoId = (m.body as C.PlanMarker).photoId!;
    expect((await fetch(`${base}/markers/mk_101_fuse/photo?staff=jonas`)).headers.get("content-type")).toBe("image/png");
    expect((await get(`/attachments/${photoId}`, JONAS)).status).toBe(404);
    const u = await call("PUT", "/floors/fp_ber_krz_101/underlay", JONAS, { dataUrl: PNG, pxPerM: 100 });
    expect(u.status).toBe(200);
    expect((await fetch(`${base}/floors/fp_ber_krz_101/underlay?staff=jonas`)).status).toBe(200);
    expect((await call("PUT", "/floors/fp_ber_krz_101/underlay", JONAS, { dataUrl: "data:text/html;base64,PGI+", pxPerM: 100 })).status).toBe(400);
    expect((await call("DELETE", "/floors/fp_ber_krz_101/underlay", JONAS)).status).toBe(204);
    expect(await orm.em.fork().count(AttachmentSchema, { ownerKind: "floor_underlay" })).toBe(0);
    expect((await call("DELETE", "/markers/mk_101_fuse/photo", JONAS)).status).toBe(204);
  });
});

describe("the tracing underlay", () => {
  it("is removed after a day: the owner keeps no original drawing", async () => {
    expect((await call("PUT", "/floors/fp_ber_krz_101/underlay", JONAS, { dataUrl: PNG, pxPerM: 100 })).status).toBe(200);
    const plans = new FloorPlansService(orm.em, services(orm).bus);
    expect(await plans.dropOldUnderlays()).toBe(0);
    expect(await plans.dropOldUnderlays(new Date(Date.now() + 25 * 60 * 60 * 1000))).toBe(1);
    expect((await orm.em.fork().findOneOrFail(FloorPlanSchema, "fp_ber_krz_101")).underlay).toBeNull();
    expect(await orm.em.fork().count(AttachmentSchema, { ownerKind: "floor_underlay" })).toBe(0);
  });
});

describe("the owner", () => {
  it("reads their apartment's plan with everyone markers only: no team marker, no photo, no underlay", async () => {
    const r = await get("/owners/o_kaiser/apartments/BER-KRZ-101/plan", KAISER);
    expect(r.status).toBe(200);
    const text = JSON.stringify(r.body);
    for (const team of ["Spare key", "Radiator bleed key", "Main water valve (building)"]) expect(text).not.toContain(team);
    expect(text).not.toMatch(/photoId|underlay|visibility/);
    expect((r.body as C.OwnerPlanView).floors[0]!.markers.map((m) => m.name)).toContain("Fuse box");
  });

  it("another owner's apartment reads as missing; another owner's portal is refused; the team's routes are not the owner's", async () => {
    expect((await get("/owners/o_brandt/apartments/BER-KRZ-101/plan", BRANDT)).status).toBe(404);
    expect((await get("/owners/o_kaiser/apartments/BER-KRZ-101/plan", BRANDT)).status).toBe(403);
    expect((await get("/apartments/BER-KRZ-101/plan", KAISER)).status).toBe(401);
    expect((await call("PATCH", "/markers/mk_101_fuse", KAISER, { note: "x" })).status).toBe(401);
  });
});

describe("the drawing editor is a colleague's", () => {
  it("without a staff id (the guest app sends none) the editor's read, a new floor, a save and the underlay are refused", async () => {
    const NOBODY = {};
    const edit = (await call("GET", "/apartments/BER-KRZ-101/plan/edit", JONAS)).body as C.FloorPlanEditView;
    const f = edit.floors[0]!;
    await call("PUT", `/floors/${f.id}/underlay`, JONAS, { dataUrl: PNG, pxPerM: 100 });
    for (const [method, path, body] of [
      ["GET", "/apartments/BER-KRZ-101/plan/edit"],
      ["POST", "/apartments/BER-KRZ-101/plan/floors", { name: "Attic" }],
      ["PUT", `/floors/${f.id}/shapes`, { shapes: f.shapes, updatedAt: f.updatedAt }],
      ["PUT", `/floors/${f.id}/underlay`, { dataUrl: PNG, pxPerM: 1 }],
      ["DELETE", `/floors/${f.id}/underlay`],
    ] as [string, string, unknown?][])
      expect([path, (await call(method, path, NOBODY, body)).status]).toEqual([path, 401]);
    expect((await fetch(`${base}/floors/${f.id}/underlay`)).status).toBe(401);
    expect((await fetch(`${base}/floors/${f.id}/underlay?staff=jonas`)).status).toBe(200);
    expect((await call("DELETE", `/floors/${f.id}/underlay`, JONAS)).status).toBe(204);
  });
});

describe("the team's plan is a colleague's", () => {
  it("without a staff id (the guest app sends none) the plan's reads, the markers' changes, their photos and cards are refused", async () => {
    const NOBODY = {};
    const c = await orm.em.fork().findOne(CaseSchema, { unit: { code: "BER-KRZ-101" } });
    expect(c).toBeTruthy();
    // The marker's photo exists, so a refusal is the guard's, not a missing photo.
    expect((await call("PUT", "/markers/mk_101_fuse/photo", JONAS, { dataUrl: PNG })).status).toBe(200);
    for (const [method, path, body] of [
      ["GET", "/apartments/BER-KRZ-101/plan"],
      ["GET", `/cases/${c!.id}/plan`],
      ["POST", "/floors/fp_ber_krz_101/markers", { kind: "iron", name: "Iron", x: 1, y: 1 }],
      ["PATCH", "/markers/mk_101_fuse", { note: "x" }],
      ["DELETE", "/markers/mk_101_fuse"],
      ["PUT", "/markers/mk_101_fuse/photo", { dataUrl: PNG }],
      ["DELETE", "/markers/mk_101_fuse/photo"],
      ["GET", "/markers/mk_101_fuse/card"],
    ] as [string, string, unknown?][])
      expect([method, path, (await call(method, path, NOBODY, body)).status]).toEqual([method, path, 401]);
    expect((await fetch(`${base}/markers/mk_101_fuse/photo`)).status).toBe(401);
    // A colleague still reads the photo from an <img> (?staff=), and the marker is unchanged.
    expect((await fetch(`${base}/markers/mk_101_fuse/photo?staff=jonas`)).status).toBe(200);
    expect(await orm.em.fork().findOne(PlanMarkerSchema, "mk_101_fuse")).toMatchObject({ note: expect.not.stringMatching(/^x$/) });
    expect((await call("DELETE", "/markers/mk_101_fuse/photo", JONAS)).status).toBe(204);
  });
});

describe("a partner's person", () => {
  it("Katrin gets 404 on every route of an Arbio apartment's plan", async () => {
    const c = await orm.em.fork().findOneOrFail(CaseSchema, { unit: { code: "BER-KRZ-101" } }, { fields: ["id"] });
    const routes: [string, string, unknown?][] = [
      ["GET", "/apartments/BER-KRZ-101/plan"],
      ["GET", "/apartments/BER-KRZ-101/plan/edit"],
      ["POST", "/apartments/BER-KRZ-101/plan/floors", { name: "Cellar" }],
      ["PATCH", "/floors/fp_ber_krz_101", { name: "x" }],
      ["DELETE", "/floors/fp_ber_kreuz_yard"],
      ["PUT", "/floors/fp_ber_krz_101/underlay", { dataUrl: PNG, pxPerM: 1 }],
      ["GET", "/floors/fp_ber_krz_101/underlay"],
      ["POST", "/floors/fp_ber_kreuz_yard/markers", { kind: "bins", name: "Bins", x: 1, y: 1 }],
      ["PATCH", "/markers/mk_101_fuse", { note: "x" }],
      ["DELETE", "/markers/mk_kreuz_main"],
      ["GET", "/markers/mk_101_fuse/photo"],
      ["GET", `/cases/${c.id}/plan`],
    ];
    for (const [method, path, body] of routes) expect([method, path, (await call(method, path, KATRIN, body)).status]).toEqual([method, path, 404]);
    expect(await orm.em.fork().count(FloorPlanSchema, {})).toBe(2);
  });

  it("a building's shared floor is every manager's with an apartment there: Katrin edits the courtyard once Isar runs one", async () => {
    expect((await call("PATCH", "/floors/fp_ber_kreuz_yard", KATRIN, { name: "Courtyard · building" })).status).toBe(404);
    const em = orm.em.fork();
    const u = await em.findOneOrFail(UnitSchema, "u_ber_krz_204");
    const was = u.manager.id;
    await em.nativeUpdate(UnitSchema, { id: u.id }, { manager: "m_isar" });
    expect((await call("PATCH", "/floors/fp_ber_kreuz_yard", KATRIN, { name: "Courtyard · building" })).status).toBe(204);
    expect((await plan("BER-KRZ-204", KATRIN)).floors.map((f) => f.id)).toEqual(["fp_ber_kreuz_yard"]);
    expect((await call("PATCH", "/floors/fp_ber_krz_101", KATRIN, { name: "x" })).status).toBe(404);
    await em.nativeUpdate(UnitSchema, { id: u.id }, { manager: was });
  });

  it("works on their own apartments: a floor and a marker on MUC-SCH-101", async () => {
    const f = await call("POST", "/apartments/MUC-SCH-101/plan/floors", KATRIN, { name: "Apartment" });
    expect(f.status).toBe(201);
    const m = await call("POST", `/floors/${f.body.id}/markers`, KATRIN, { kind: "fuse_box", name: "Fuse box", x: 1, y: 1 });
    expect(m.status).toBe(201);
    expect((await plan("MUC-SCH-101", KATRIN)).floors[0]!.markers.map((x) => x.name)).toEqual(["Fuse box"]);
    expect((await call("DELETE", `/floors/${f.body.id}`, KATRIN)).status).toBe(204);
  });
});

describe("events", () => {
  it("every change says unit.changed; a building floor's change says it to every apartment there; never a code", async () => {
    const since = new Date();
    await call("PATCH", "/markers/mk_101_aid", JONAS, { note: "On top of the fridge, in the white box." });
    await call("PATCH", "/floors/fp_ber_kreuz_yard", JONAS, { name: "Courtyard · building" });
    const events = (await eventsSince(since)).filter((e) => e.type === "unit.changed") as Extract<C.DomainEvent, { type: "unit.changed" }>[];
    expect(events.filter((e) => e.change === "marker").map((e) => e.unitId)).toEqual(["u_ber_krz_101"]);
    const building = (await orm.em.fork().find(UnitSchema, { building: "b_ber_kreuz" }, { fields: ["id"] })).map((u) => u.id).sort();
    expect(events.filter((e) => e.change === "floor_plan").map((e) => e.unitId).sort()).toEqual(building);
    const door = (await currentSecret(orm.em.fork(), "u_ber_krz_101", "door"))!;
    expect(JSON.stringify(events)).not.toContain(door);
  });
});
