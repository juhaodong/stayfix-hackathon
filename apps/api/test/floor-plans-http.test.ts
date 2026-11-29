/**
 * Floor plans and markers, over http on the demo seed. The team reads an apartment's floors
 * (its own and its building's) with every marker; rooms are worked out from the walls on every save; no
 * text on the plan carries a code; spare keys and keyboxes are team only; a stale save answers 409; the
 * owner reads the plan read-only with everyone markers only; a partner's person (Petra) gets 404 on every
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
import { currentSecret, guestDoorCode, setSecret } from "../src/domain/access-codes.js";
import { FloorPlansService } from "../src/domain/floor-plans.service.js";
import { floorPlanProblems } from "../src/seed/base.js";
import { DomainModule } from "../src/domain/domain.module.js";
import { AttachmentSchema, CaseSchema, EventSchema, FloorPlanSchema, ManagerSchema, PlanMarkerSchema, ReservationSchema, UnitSchema } from "../src/entities/index.js";
import { AccessModule } from "../src/http/access.js";
import { AttachmentsController } from "../src/http/attachments.controller.js";
import { FloorPlansController } from "../src/http/floor-plans.controller.js";
import config from "../src/mikro-orm.config.js";
import { ReadModule } from "../src/read/read.module.js";
import { seedBase } from "../src/seed/base.js";
import { seedDemo } from "../src/seed/demo.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTeam, createTestOrm, services } from "./db.js";

const PETRA = { "x-staff-id": "petra", "x-staff-name": "Petra Brandl" };
const JONAS_ID = "8f743b3dd2a2a18bd68c8663";
const JONAS = { "x-staff-id": JONAS_ID, "x-staff-name": "Jonas Albrecht" };
const LINDENHOF_ID = "7744564f62565b04b93a2314";
const LINDENHOF = { "x-owner-id": LINDENHOF_ID, "x-owner-name": "Lindenhof Grundbesitz GmbH" };
const AKSOY_ID = "2fcb089de60880a30459fbe0";
const AKSOY = { "x-owner-id": AKSOY_ID, "x-owner-name": "Mehmet Aksoy" };
const APT = "LST-7304";
const APT_ID = "unt-a80ad179fd0b";
const SAME_BUILDING = "LST-7303";
const SAME_BUILDING_ID = "unt-f781c5368a2e";
const ELSEWHERE = "LST-7305";
const PARTNER_APT = "LST-7310";
const LINDENHOF_BACK = "bld-650cdd7b0c00";
const FLOOR = "fpl-a80ad1790001";
const YARD = "fpl-650cdd7b0001";
const FUSE = "pmk-a80ad1790000";
const SPARE_KEY = "pmk-a80ad1790002";
const EXTINGUISHER = "pmk-a80ad1790003";
const FIRST_AID = "pmk-a80ad1790005";
const YARD_MAIN = "pmk-650cdd7b0002";
const ANNA = "rsv-3eeb36b503f1";
/** Anna's code for Loft 31's lock, valid during her stay. */
const annaCode = async () => {
  const em = orm.em.fork();
  const anna = await em.findOneOrFail(ReservationSchema, ANNA);
  return (await guestDoorCode(em, { id: ANNA, unitId: APT_ID }, new Date(anna.checkInAt.getTime() + 60_000)))!;
};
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
const plan = async (code = APT, who = JONAS) => (await get(`/apartments/${code}/plan`, who)).body as C.FloorPlanView;
const floorOf = async (id = FLOOR) => (await plan()).floors.find((f) => f.id === id)!;
const eventsSince = async (since: Date) => (await orm.em.fork().find(EventSchema, { at: { $gt: since } }, { orderBy: { at: "asc" } })).map((e) => e.payload as C.DomainEvent);

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const s = services(orm);
  const done = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle: done });
  // A partner manager running Stadtbahn Studio with its own team.
  const em = orm.em.fork();
  em.create(ManagerSchema, { id: "m_partner", name: "Partner Homes", kind: "third_party" });
  await em.flush();
  await createTeam(em, { manager: "m_partner", id: "t_partner_wien", kind: "property_management", name: "Partner Homes Wien", city: "Wien", people: [{ id: "petra", name: "Petra Brandl" }], leadId: "petra" });
  await em.flush();
  await em.nativeUpdate(UnitSchema, { idReference: PARTNER_APT }, { manager: "m_partner" });
  // The apartments this file starts without a plan of their own: the seed draws one for every apartment.
  const bare = await em.find(FloorPlanSchema, { unit: { idReference: { $in: [SAME_BUILDING, ELSEWHERE, PARTNER_APT] } } }, { fields: ["id"] });
  await em.nativeDelete(PlanMarkerSchema, { floor: { $in: bare.map((f) => f.id) } });
  await em.nativeDelete(FloorPlanSchema, { id: { $in: bare.map((f) => f.id) } });
  class TestApp {}
  Module({
    imports: [MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }), EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }), DomainModule, AccessModule, ReadModule],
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
    expect(p.code).toBe(APT);
    expect(p.floors.map((f) => [f.name, f.scope])).toEqual([
      ["Apartment · 3rd floor", "unit"],
      ["Courtyard · Lindenhof", "building"],
    ]);
    const apt = p.floors[0]!;
    expect(apt.shapes.rooms.map((r) => [r.name, r.area])).toEqual([
      ["Living room with kitchen", 15.4],
      ["Bedroom", 15.4],
      ["Bathroom", 7.2],
      ["Hallway", 5.9],
      ["Gallery", 8.5],
    ]);
    expect(apt.shapes.rooms.every((r) => (r.polygon?.length ?? 0) >= 4)).toBe(true);
    expect(apt.markers.map((m) => m.name)).toContain("Fuse box");
    expect(apt.markers.filter((m) => m.visibility === "team").map((m) => m.kind).sort()).toEqual(["heating", "spare_key"]);
    expect(p.floors[1]!.markers.filter((m) => m.visibility === "team").map((m) => m.name).sort()).toEqual(["Backup key box", "Main water valve (building)"]);
  });

  it("another apartment of the same building shows the same courtyard; one elsewhere has no plan", async () => {
    expect((await plan(SAME_BUILDING)).floors.map((f) => f.id)).toEqual([YARD]);
    expect((await plan(ELSEWHERE)).floors).toEqual([]);
  });

  it("the editor's read has each floor's underlay; the team's has none; the case's plan is its apartment's", async () => {
    const edit = (await get(`/apartments/${APT}/plan/edit`, JONAS)).body as C.FloorPlanEditView;
    expect(edit.floors.map((f) => f.underlay)).toEqual([null, null]);
    expect(JSON.stringify(await plan())).not.toContain("underlay");
    const c = await orm.em.fork().findOneOrFail(CaseSchema, { unit: { idReference: APT } }, { fields: ["id"] });
    expect(((await get(`/cases/${c.id}/plan`, JONAS)).body as C.FloorPlanView).floors.length).toBe(2);
  });
});

describe("saving a drawing", () => {
  it("rooms are worked out here, whatever the editor sent; a gap opens the room; anchors on furniture that is gone drop", async () => {
    const f = await floorOf();
    const shapes: C.FloorShapes = structuredClone(f.shapes);
    // The client's own polygons and areas are ignored.
    shapes.rooms = shapes.rooms.map((r) => ({ ...r, polygon: [[0, 0], [1, 0], [1, 1]], area: 999 }));
    // The wall between the hallway and the gallery goes: one area, named by the first label inside it.
    shapes.walls = shapes.walls.filter((w) => w.id !== "w4");
    shapes.openings = shapes.openings.filter((o) => o.wall !== "w4");
    // The shoe cabinet goes: the fuse box keeps its place, without it.
    shapes.furniture = shapes.furniture.filter((x) => x.id !== "f_shoe");
    const r = await call("PUT", `/floors/${f.id}/shapes`, JONAS, { shapes, updatedAt: f.updatedAt });
    expect(r.status).toBe(200);
    const saved = r.body as C.PlanFloor;
    expect(saved.shapes.rooms.find((x) => x.name === "Hallway")!.area).toBeGreaterThan(14);
    expect(saved.shapes.rooms.find((x) => x.name === "Bedroom")!.area).toBe(15.4);
    expect(saved.markers.find((m) => m.kind === "fuse_box")!.anchor).toBeNull();
    // The old read is stale now: 409, and nothing changes.
    const stale = await call("PUT", `/floors/${f.id}/shapes`, JONAS, { shapes: f.shapes, updatedAt: f.updatedAt });
    expect(stale.status).toBe(409);
    expect(stale.body.error.message).toMatch(/Someone else changed this plan/);
    // Put it back, so the rest reads the seed's drawing.
    const back = await call("PUT", `/floors/${f.id}/shapes`, JONAS, { shapes: f.shapes, updatedAt: saved.updatedAt });
    expect(back.status).toBe(200);
    await call("PATCH", `/markers/${FUSE}`, JONAS, { anchor: { furnitureId: "f_shoe", rel: "above" } });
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
    const door = await annaCode();
    expect(door).toBeTruthy();
    for (const body of [{ note: `The code is ${door}` }, { note: "Try 4821 first" }, { name: `Box ${door}` }, { aliases: [`k${door}`] }]) {
      const r = await call("PATCH", `/markers/${FUSE}`, JONAS, body);
      expect(r.status).toBe(400);
      expect(r.body.error.message).toBe(NO_CODES);
    }
    expect((await orm.em.fork().findOneOrFail(PlanMarkerSchema, FUSE)).note).toBe("Next to the entrance, white cover. Switches up = on.");
  });

  it("a door code the apartment had before is refused too", async () => {
    const em = orm.em.fork();
    const left = await em.findOne(ReservationSchema, { unit: APT_ID, checkOutAt: { $lt: new Date() }, lifecycleState: { $ne: "cancelled" } }, { orderBy: { checkOutAt: "desc" } });
    const old = (await guestDoorCode(em, { id: left!.id, unitId: APT_ID }, new Date(left!.checkInAt.getTime() + 60_000)))!;
    expect(old).toBeTruthy();
    await setSecret(em, { unitId: APT_ID, which: "door", secret: "Kx9-new", by: "test" });
    await em.flush();
    const r = await call("PATCH", `/markers/${EXTINGUISHER}`, JONAS, { note: `Old code ${old.split("").join(" ")}` });
    expect(r.status).toBe(400);
    expect((await call("PATCH", `/markers/${EXTINGUISHER}`, JONAS, { note: "Behind Kx9-new" })).status).toBe(400);
  });

  it("the seed's plans pass the same rules: a keybox for everyone or a code in a note is a seed problem", () => {
    const units = [{ id: "u1", buildingId: "b1", codes: ["482915", "pw-long-1"] }];
    const floor = (markers: object[]) => [{ id: "f1", unitId: "u1", buildingId: null, shapes: { rooms: [], furniture: [], openings: [] }, markers: markers as never }];
    expect(floorPlanProblems(floor([{ id: "m1", kind: "fuse_box", name: "Fuse box", note: "White cover", aliases: [] }]), units)).toEqual([]);
    expect(floorPlanProblems(floor([{ id: "m2", kind: "keybox", name: "Keybox", note: "", aliases: [], visibility: "everyone" }]), units)).toEqual(["marker m2: a keybox is team only"]);
    expect(floorPlanProblems(floor([{ id: "m3", kind: "router", name: "Router", note: "Password pw-long-1", aliases: [] }]), units)).toEqual(['marker m3: "Password pw-long-1" carries a code']);
  });

  it("a furniture or room name with the Wi-Fi password is refused; a building floor checks every apartment's codes", async () => {
    const wifi = (await currentSecret(orm.em.fork(), SAME_BUILDING_ID, "wifi"))!;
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
    const r = await call("PATCH", `/markers/${SPARE_KEY}`, JONAS, { visibility: "everyone" });
    expect(r.status).toBe(400);
    const box = await call("POST", `/floors/${FLOOR}/markers`, JONAS, { kind: "keybox", name: "Keybox", x: 3.2, y: 5.5 });
    expect(box.status).toBe(201);
    expect((box.body as C.PlanMarker).visibility).toBe("team");
    expect((await call("DELETE", `/markers/${box.body.id}`, JONAS)).status).toBe(204);
  });

  it("refuses an anchor on furniture that is not on the floor and a place outside the plan", async () => {
    expect((await call("POST", `/floors/${FLOOR}/markers`, JONAS, { kind: "iron", name: "Iron", x: 5, y: 1, anchor: { furnitureId: "f_bins", rel: "in" } })).status).toBe(400);
    expect((await call("POST", `/floors/${FLOOR}/markers`, JONAS, { kind: "iron", name: "Iron", x: 50, y: 1 })).status).toBe(400);
  });

  it("a photo and an underlay are the team's: served on their own routes, never by /attachments/:id", async () => {
    const m = await call("PUT", `/markers/${FUSE}/photo`, JONAS, { dataUrl: PNG });
    expect(m.status).toBe(200);
    const photoId = (m.body as C.PlanMarker).photoId!;
    expect((await fetch(`${base}/markers/${FUSE}/photo?staff=${JONAS_ID}`)).headers.get("content-type")).toBe("image/png");
    expect((await get(`/attachments/${photoId}`, JONAS)).status).toBe(404);
    const u = await call("PUT", `/floors/${FLOOR}/underlay`, JONAS, { dataUrl: PNG, pxPerM: 100 });
    expect(u.status).toBe(200);
    expect((await fetch(`${base}/floors/${FLOOR}/underlay?staff=${JONAS_ID}`)).status).toBe(200);
    expect((await call("PUT", `/floors/${FLOOR}/underlay`, JONAS, { dataUrl: "data:text/html;base64,PGI+", pxPerM: 100 })).status).toBe(400);
    expect((await call("DELETE", `/floors/${FLOOR}/underlay`, JONAS)).status).toBe(204);
    expect(await orm.em.fork().count(AttachmentSchema, { ownerKind: "floor_underlay" })).toBe(0);
    expect((await call("DELETE", `/markers/${FUSE}/photo`, JONAS)).status).toBe(204);
  });
});

describe("the tracing underlay", () => {
  it("is removed after a day: the owner keeps no original drawing", async () => {
    expect((await call("PUT", `/floors/${FLOOR}/underlay`, JONAS, { dataUrl: PNG, pxPerM: 100 })).status).toBe(200);
    const plans = new FloorPlansService(orm.em, services(orm).bus);
    expect(await plans.dropOldUnderlays()).toBe(0);
    expect(await plans.dropOldUnderlays(new Date(Date.now() + 25 * 60 * 60 * 1000))).toBe(1);
    expect((await orm.em.fork().findOneOrFail(FloorPlanSchema, FLOOR)).underlay).toBeNull();
    expect(await orm.em.fork().count(AttachmentSchema, { ownerKind: "floor_underlay" })).toBe(0);
  });
});

describe("the owner", () => {
  it("reads their apartment's plan with everyone markers only: no team marker, no photo, no underlay", async () => {
    const r = await get(`/owners/${LINDENHOF_ID}/apartments/${APT}/plan`, LINDENHOF);
    expect(r.status).toBe(200);
    const text = JSON.stringify(r.body);
    for (const team of ["Spare key", "Electric heater", "Main water valve (building)", "Backup key box"]) expect(text).not.toContain(team);
    expect(text).not.toMatch(/photoId|underlay|visibility/);
    expect((r.body as C.OwnerPlanView).floors[0]!.markers.map((m) => m.name)).toContain("Fuse box");
  });

  it("another owner's apartment reads as missing; another owner's portal is refused; the team's routes are not the owner's", async () => {
    expect((await get(`/owners/${AKSOY_ID}/apartments/${APT}/plan`, AKSOY)).status).toBe(404);
    expect((await get(`/owners/${LINDENHOF_ID}/apartments/${APT}/plan`, AKSOY)).status).toBe(403);
    expect((await get(`/apartments/${APT}/plan`, LINDENHOF)).status).toBe(401);
    expect((await call("PATCH", `/markers/${FUSE}`, LINDENHOF, { note: "x" })).status).toBe(401);
  });
});

describe("the drawing editor is a colleague's", () => {
  it("without a staff id (the guest app sends none) the editor's read, a new floor, a save and the underlay are refused", async () => {
    const NOBODY = {};
    const edit = (await call("GET", `/apartments/${APT}/plan/edit`, JONAS)).body as C.FloorPlanEditView;
    const f = edit.floors[0]!;
    await call("PUT", `/floors/${f.id}/underlay`, JONAS, { dataUrl: PNG, pxPerM: 100 });
    for (const [method, path, body] of [
      ["GET", `/apartments/${APT}/plan/edit`],
      ["POST", `/apartments/${APT}/plan/floors`, { name: "Attic" }],
      ["PUT", `/floors/${f.id}/shapes`, { shapes: f.shapes, updatedAt: f.updatedAt }],
      ["PUT", `/floors/${f.id}/underlay`, { dataUrl: PNG, pxPerM: 1 }],
      ["DELETE", `/floors/${f.id}/underlay`],
    ] as [string, string, unknown?][])
      expect([path, (await call(method, path, NOBODY, body)).status]).toEqual([path, 401]);
    expect((await fetch(`${base}/floors/${f.id}/underlay`)).status).toBe(401);
    expect((await fetch(`${base}/floors/${f.id}/underlay?staff=${JONAS_ID}`)).status).toBe(200);
    expect((await call("DELETE", `/floors/${f.id}/underlay`, JONAS)).status).toBe(204);
  });
});

describe("the team's plan is a colleague's", () => {
  it("without a staff id (the guest app sends none) the plan's reads, the markers' changes, their photos and cards are refused", async () => {
    const NOBODY = {};
    const c = await orm.em.fork().findOne(CaseSchema, { unit: { idReference: APT } });
    expect(c).toBeTruthy();
    // The marker's photo exists, so a refusal is the guard's, not a missing photo.
    expect((await call("PUT", `/markers/${FUSE}/photo`, JONAS, { dataUrl: PNG })).status).toBe(200);
    for (const [method, path, body] of [
      ["GET", `/apartments/${APT}/plan`],
      ["GET", `/cases/${c!.id}/plan`],
      ["POST", `/floors/${FLOOR}/markers`, { kind: "iron", name: "Iron", x: 1, y: 1 }],
      ["PATCH", `/markers/${FUSE}`, { note: "x" }],
      ["DELETE", `/markers/${FUSE}`],
      ["PUT", `/markers/${FUSE}/photo`, { dataUrl: PNG }],
      ["DELETE", `/markers/${FUSE}/photo`],
      ["GET", `/markers/${FUSE}/card`],
    ] as [string, string, unknown?][])
      expect([method, path, (await call(method, path, NOBODY, body)).status]).toEqual([method, path, 401]);
    expect((await fetch(`${base}/markers/${FUSE}/photo`)).status).toBe(401);
    // A colleague still reads the photo from an <img> (?staff=), and the marker is unchanged.
    expect((await fetch(`${base}/markers/${FUSE}/photo?staff=${JONAS_ID}`)).status).toBe(200);
    expect(await orm.em.fork().findOne(PlanMarkerSchema, FUSE)).toMatchObject({ note: expect.not.stringMatching(/^x$/) });
    expect((await call("DELETE", `/markers/${FUSE}/photo`, JONAS)).status).toBe(204);
  });
});

describe("a partner's person", () => {
  it("Petra gets 404 on every route of an Arbio apartment's plan", async () => {
    const c = await orm.em.fork().findOneOrFail(CaseSchema, { unit: { idReference: APT } }, { fields: ["id"] });
    const routes: [string, string, unknown?][] = [
      ["GET", `/apartments/${APT}/plan`],
      ["GET", `/apartments/${APT}/plan/edit`],
      ["POST", `/apartments/${APT}/plan/floors`, { name: "Cellar" }],
      ["PATCH", `/floors/${FLOOR}`, { name: "x" }],
      ["DELETE", `/floors/${YARD}`],
      ["PUT", `/floors/${FLOOR}/underlay`, { dataUrl: PNG, pxPerM: 1 }],
      ["GET", `/floors/${FLOOR}/underlay`],
      ["POST", `/floors/${YARD}/markers`, { kind: "bins", name: "Bins", x: 1, y: 1 }],
      ["PATCH", `/markers/${FUSE}`, { note: "x" }],
      ["DELETE", `/markers/${YARD_MAIN}`],
      ["GET", `/markers/${FUSE}/photo`],
      ["GET", `/cases/${c.id}/plan`],
    ];
    for (const [method, path, body] of routes) expect([method, path, (await call(method, path, PETRA, body)).status]).toEqual([method, path, 404]);
    expect(await orm.em.fork().count(FloorPlanSchema, {})).toBe(28);
  });

  it("a building's shared floor is every manager's with an apartment there: Petra edits the courtyard once her manager runs one", async () => {
    expect((await call("PATCH", `/floors/${YARD}`, PETRA, { name: "Courtyard · building" })).status).toBe(404);
    const em = orm.em.fork();
    const u = await em.findOneOrFail(UnitSchema, SAME_BUILDING_ID);
    const was = u.manager.id;
    await em.nativeUpdate(UnitSchema, { id: u.id }, { manager: "m_partner" });
    expect((await call("PATCH", `/floors/${YARD}`, PETRA, { name: "Courtyard · building" })).status).toBe(204);
    expect((await plan(SAME_BUILDING, PETRA)).floors.map((f) => f.id)).toEqual([YARD]);
    expect((await call("PATCH", `/floors/${FLOOR}`, PETRA, { name: "x" })).status).toBe(404);
    await em.nativeUpdate(UnitSchema, { id: u.id }, { manager: was });
  });

  it("works on their own apartments: a floor and a marker on Stadtbahn Studio", async () => {
    const f = await call("POST", `/apartments/${PARTNER_APT}/plan/floors`, PETRA, { name: "Apartment" });
    expect(f.status).toBe(201);
    const m = await call("POST", `/floors/${f.body.id}/markers`, PETRA, { kind: "fuse_box", name: "Fuse box", x: 1, y: 1 });
    expect(m.status).toBe(201);
    expect((await plan(PARTNER_APT, PETRA)).floors[0]!.markers.map((x) => x.name)).toEqual(["Fuse box"]);
    expect((await call("DELETE", `/floors/${f.body.id}`, PETRA)).status).toBe(204);
  });
});

describe("events", () => {
  it("every change says unit.changed; a building floor's change says it to every apartment there; never a code", async () => {
    const since = new Date();
    await call("PATCH", `/markers/${FIRST_AID}`, JONAS, { note: "On top of the fridge, in the white box." });
    await call("PATCH", `/floors/${YARD}`, JONAS, { name: "Courtyard · building" });
    const events = (await eventsSince(since)).filter((e) => e.type === "unit.changed") as Extract<C.DomainEvent, { type: "unit.changed" }>[];
    expect(events.filter((e) => e.change === "marker").map((e) => e.unitId)).toEqual([APT_ID]);
    const building = (await orm.em.fork().find(UnitSchema, { building: LINDENHOF_BACK }, { fields: ["id"] })).map((u) => u.id).sort();
    expect(events.filter((e) => e.change === "floor_plan").map((e) => e.unitId).sort()).toEqual(building);
    const door = await annaCode();
    expect(JSON.stringify(events)).not.toContain(door);
  });
});
