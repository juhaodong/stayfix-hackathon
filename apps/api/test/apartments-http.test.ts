/**
 * The apartments API on the demo seed, over http. The list by city and the city picker,
 * one apartment's page and its tabs, blocked days, the steps of getting in, and the codes: a Show is
 * logged and returns the code to the colleague only; a change is logged and never carries the code into
 * an event or a log row. A partner's person (Katrin) gets 404 on every route of an Arbio apartment.
 */
import { MikroOrmModule } from "@mikro-orm/nestjs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { Module, type INestApplication } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { currentSecret } from "../src/domain/access-codes.js";
import { DomainModule } from "../src/domain/domain.module.js";
import { DocumentsModule } from "../src/documents/documents.module.js";
import { AccessLogSchema, EventSchema, MessageSchema, TicketSchema, UnitBlockSchema, UnitSchema } from "../src/entities/index.js";
import { AccessModule } from "../src/http/access.js";
import { HTTP_GLOBALS } from "../src/app.module.js";
import { ApartmentsController } from "../src/http/apartments.controller.js";
import config from "../src/mikro-orm.config.js";
import { ReadModule } from "../src/read/read.module.js";
import { seedBase } from "../src/seed/base.js";
import { seedDemo } from "../src/seed/demo.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTestOrm, services } from "./db.js";

const KATRIN = { "x-staff-id": "katrin", "x-staff-name": "Katrin Huber" };
const LENA = { "x-staff-id": "lena", "x-staff-name": "Lena Meyer" };
const JONAS = { "x-staff-id": "jonas", "x-staff-name": "Jonas Becker" };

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
  return { status: r.status, body: json as Record<string, any> };
};
const get = (path: string, who: Record<string, string>) => call("GET", path, who);

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const s = services(orm);
  const done = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle: done });
  class TestApp {}
  Module({
    imports: [MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }), EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }), DomainModule, AccessModule, ReadModule, DocumentsModule],
    controllers: [ApartmentsController],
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

describe("the list and the city picker", () => {
  it("the cities a viewer may see, with counts; Katrin only Munich", async () => {
    const lena = (await get("/apartments/cities", LENA)).body as unknown as { city: string; apartments: number; mine: boolean }[];
    expect(lena.map((c) => [c.city, c.apartments])).toEqual([
      ["Berlin", 15],
      ["Cologne", 8],
      ["Frankfurt", 6],
      ["Hamburg", 12],
      ["Leipzig", 5],
      ["Munich", 4],
      ["Salzburg", 4],
      ["Vienna", 3],
    ]);
    expect(lena.filter((c) => c.mine).map((c) => c.city)).toEqual(["Berlin"]);
    const katrin = (await get("/apartments/cities", KATRIN)).body as unknown as { city: string; mine: boolean }[];
    expect(katrin.map((c) => [c.city, c.mine])).toEqual([["Munich", true]]);
  });

  it("one city's rows by address, with the nights, the owner, who is on duty and the open case", async () => {
    const rows = (await get("/apartments?city=Berlin", JONAS)).body as unknown as any[];
    expect(rows).toHaveLength(15);
    expect([...new Set(rows.map((r) => r.address.street))]).toEqual(["Bergmannstraße 5", "Kastanienallee 12", "Linienstraße 112", "Oranienstraße 31"]);
    const krz = rows.find((r) => r.code === "BER-KRZ-101");
    expect(krz).toMatchObject({ bedrooms: 2, sleeps: 4, address: { postcode: "10999", district: "Kreuzberg", floor: 1 }, owner: { name: "Kaiser Immobilien GmbH", approvalLimitEur: 800 }, staying: { guest: "James H." } });
    expect(krz.nights).toHaveLength(7);
    // On duty by F1a's rule (onDutyOf): the teams' people on duty (Aylin, Lena) and anyone with a job in hand.
    expect(krz.managedBy.onDuty.map((p: { name: string }) => p.name)).toEqual(expect.arrayContaining(["Aylin Demir", "Lena Meyer"]));
    // BER-PBG-101 is out of use for the first nights.
    expect(rows.find((r) => r.code === "BER-PBG-101").nights[0].state).toBe("out");
    // The boiler's service (in 12 days) is not within the next 7.
    expect(krz.maintenance.titles.every((t: string) => !/Boiler service/.test(t))).toBe(true);
    // Without a city: the viewer's own (Jonas is in Berlin).
    expect(((await get("/apartments", JONAS)).body as unknown as any[]).map((r) => r.city)).toEqual(Array(15).fill("Berlin"));
    // Katrin asking for Berlin gets nothing of Arbio's.
    expect((await get("/apartments?city=Berlin", KATRIN)).body).toEqual([]);
  });
});

describe("one apartment", () => {
  it("the page: header, facts and Now", async () => {
    const v = (await get("/apartments/BER-KRZ-101", JONAS)).body;
    expect(v).toMatchObject({
      code: "BER-KRZ-101",
      lead: "Spacious 2-bedroom in Oranienstraße · Oranienstraße 31, 10999 Berlin, floor 1 · 2 bedrooms, sleeps 4 · Managed by Arbio",
      status: { word: "Guest here now", tone: "open" },
      facts: { owner: "Kaiser Immobilien GmbH · OK needed above €800", gettingIn: "Keypad at the building door, then keybox", wifi: "Stay-BER-KRZ-101 · FRITZ!Box 7590" },
      now: { staying: { person: { name: "James Haddad" }, guests: 3 }, next: { person: { name: "Anna Patel" } } },
    });
    expect(v.now.staying.line).toMatch(/^\d+ \w+ to \w{3} \d+ \w+, checks out \d\d:\d\d · Booking\.com · business$/);
    expect(JSON.stringify(v)).not.toMatch(/731812|stay-868255|4711/);
  });

  it("the calendar: the stays by night, the blocked days, the boiler's service", async () => {
    const c = (await get("/apartments/BER-KRZ-101/calendar", JONAS)).body;
    expect(c.weeks).toBe(5);
    expect(c.stays.map((s: { label: string; state: string }) => [s.label, s.state])).toEqual(expect.arrayContaining([["James Haddad · 3 guests", "here"], ["Anna Patel · 3 guests", "coming"], ["Sofia Rossi · 2 guests", "coming"]]));
    expect(c.blocks.map((b: { reason: string }) => b.reason)).toEqual(["New kitchen worktop"]);
    expect(c.items.find((i: { label: string }) => i.label === "Boiler service")).toMatchObject({ kind: "maintenance", time: "09:00" });
  });

  it("a building-wide job is the building team's on the apartment pages, as routing has it (the lift at Linienstraße 112)", async () => {
    const lift = await orm.em.fork().findOneOrFail(TicketSchema, { case: { playbookId: "lift_out_of_order" } }, { populate: ["case"] });
    expect(lift.case?.wholeBuilding).toBe(true);
    const c = (await get("/apartments/BER-MIT-101/calendar", JONAS)).body;
    const item = c.items.find((i: { id: string }) => i.id === lift.id);
    expect(item?.detail.who).toMatchObject({ team: "Building services" });
    const t = (await get("/apartments/BER-MIT-101/teams", JONAS)).body;
    // The lift job counts with the building team ("1 open"), not with Maintenance Berlin.
    expect(t.teams.find((x: { name: string }) => x.name === "Building services")?.open).toMatchObject({ word: expect.stringMatching(/open|to pick up|today/) });
  });

  it("the teams: lead, who is on duty, people; Sven leads Local team Berlin, Aylin is on duty", async () => {
    const t = (await get("/apartments/BER-KRZ-101/teams", JONAS)).body;
    expect(t.managedBy).toBe("Managed by Arbio, Berlin");
    const local = t.teams.find((x: { name: string }) => x.name === "Local team Berlin");
    expect(local).toMatchObject({ lead: { name: "Sven Hoffmann" }, onDuty: { person: { name: "Aylin Demir" } } });
    expect(t.teams.map((x: { name: string }) => x.name)).toEqual(["Maintenance Berlin", "Local team Berlin", "Cleaning Berlin", "Guest Communication", "Building services"]);
  });

  it("the details and the access tab: neighbours, the owner, steps, codes only as labels", async () => {
    const d = (await get("/apartments/BER-KRZ-101/details", JONAS)).body;
    expect(d.location).toMatchObject({ address: "Oranienstraße 31, 10999 Berlin · Kreuzberg", sameBuilding: ["BER-KRZ-102", "BER-KRZ-203", "BER-KRZ-204"], sameBuildingLine: "· all Kaiser Immobilien GmbH" });
    expect(d.owner).toMatchObject({ name: "Kaiser Immobilien GmbH", contact: "verwaltung@kaiser-immo.example.com" });
    expect(d.appliances.find((a: { name: string }) => a.name === "Boiler")).toMatchObject({ model: "Vaillant ecoTEC plus", service: expect.stringMatching(/^Service due \d+ \w+$/) });
    const a = (await get("/apartments/BER-KRZ-101/access", JONAS)).body;
    expect(a.steps.map((s: { title: string; code: { which: string } | null }) => [s.title, s.code?.which ?? null])).toEqual([
      ["Street door, Oranienstraße 31", "door"],
      ["Courtyard, staircase B", null],
      ["Keybox next to the apartment door", "keybox"],
      ["Apartment door", null],
    ]);
    expect(JSON.stringify([d, a])).not.toMatch(/731812|stay-868255|4711/);
  });
});

describe("commands", () => {
  it("Show: logged with who asked, returned only to them, masked again after 30 s; no code in events or logs", async () => {
    const shown = await call("POST", "/apartments/BER-KRZ-101/access/codes/door/show", LENA);
    expect(shown.status).toBe(201);
    expect(shown.body).toMatchObject({ which: "door", value: "731812" });
    expect(Date.parse(shown.body.until) - Date.parse(shown.body.shownAt)).toBe(30_000);
    const em = orm.em.fork();
    const log = await em.find(AccessLogSchema, { kind: "shown" }, { populate: ["staff"] });
    expect(log.map((l) => [l.which, l.staff?.id, l.detail])).toEqual([["door", "lena", "The door code was shown to Lena Meyer."]]);
    // The same Idempotency-Key twice still reaches the route twice: every Show is logged.
    for (let i = 0; i < 2; i++) {
      const r = await fetch(`${base}/apartments/BER-KRZ-102/access/codes/door/show`, { method: "POST", headers: { ...LENA, "idempotency-key": "show-twice" } });
      expect(r.status).toBe(201);
    }
    expect(await orm.em.fork().count(AccessLogSchema, { kind: "shown", unit: "u_ber_krz_102" })).toBe(2);
    // A guest or an owner cannot: without a colleague's id the route is not there.
    expect((await call("POST", "/apartments/BER-KRZ-101/access/codes/door/show", {})).status).toBe(401);
    expect((await call("POST", "/apartments/BER-KRZ-101/access/codes/nope/show", LENA)).status).toBe(400);
  });

  it("Change now and tell the guest: the code changes, Fixie posts it in the chat, the log says who; no event carries it", async () => {
    const r = await call("POST", "/apartments/BER-KRZ-101/access/codes", JONAS, { which: "door", code: "246810", from: "now", tellGuest: true });
    expect(r.status).toBe(201);
    const em = orm.em.fork();
    const u = await em.findOneOrFail(UnitSchema, { code: "BER-KRZ-101" });
    expect(await currentSecret(em, u.id, "door")).toBe("246810");
    const msg = await em.findOne(MessageSchema, { text: { $like: "%246810%" } });
    expect(msg?.text).toBe("James, the door code has changed. The new one is **246810**.");
    const changed = await em.find(AccessLogSchema, { kind: "changed" }, { populate: ["staff"] });
    expect(changed.map((l) => [l.staff?.id, l.detail])).toEqual([["jonas", "The door code was changed by Jonas Becker, from now."]]);
    const text = JSON.stringify([(await em.find(EventSchema, {})).map((e) => e.payload), (await em.find(AccessLogSchema, {})).map((l) => l.detail)]);
    expect(text).not.toMatch(/246810|731812/);
    expect((await em.find(EventSchema, { type: "unit.changed" })).map((e) => e.payload)).toEqual(expect.arrayContaining([expect.objectContaining({ change: "access_code", which: "door", unitId: u.id })]));
  });

  it("Change at the next turnover: the guest in house keeps theirs until they leave", async () => {
    await call("POST", "/apartments/BER-KRZ-101/access/codes", JONAS, { which: "keybox", code: "8080", from: "next_turnover", tellGuest: false });
    const em = orm.em.fork();
    const u = await em.findOneOrFail(UnitSchema, { code: "BER-KRZ-101" });
    expect(await currentSecret(em, u.id, "keybox")).toBe("4711");
    expect(await currentSecret(em, u.id, "keybox", new Date(Date.now() + 5 * 86_400_000))).toBe("8080");
  });

  it("blocked days: added, shown on the nights, removed", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const made = await call("POST", "/apartments/BER-KRZ-204/blocks", JONAS, { from: today, to: today, reason: "Painting" });
    expect(made.status).toBe(201);
    const row = ((await get("/apartments?city=Berlin", JONAS)).body as unknown as any[]).find((r) => r.code === "BER-KRZ-204");
    expect(row.nights[0].state).toBe("out");
    expect((await call("DELETE", `/apartments/BER-KRZ-204/blocks/${made.body.id}`, JONAS)).status).toBe(204);
    expect((await orm.em.fork().findOneOrFail(UnitBlockSchema, made.body.id)).removedAt).not.toBeNull();
    expect((await call("POST", "/apartments/BER-KRZ-204/blocks", JONAS, { from: today, to: "2020-01-01", reason: "x" })).status).toBe(400);
  });

  it("the steps of getting in: edited, logged", async () => {
    const steps = [{ title: "Street door", text: "Type the code and press #.", code: "door" }];
    expect((await call("PATCH", "/apartments/BER-KRZ-102/access", JONAS, { steps })).status).toBe(204);
    expect(((await get("/apartments/BER-KRZ-102/access", JONAS)).body.steps as { title: string }[]).map((s) => s.title)).toEqual(["Street door"]);
    expect((await orm.em.fork().find(AccessLogSchema, { kind: "steps_edited" })).map((l) => l.detail)).toEqual(["The steps of getting in were edited by Jonas Becker."]);
  });
});

describe("a partner's person", () => {
  it("gets 404 on every route of an Arbio apartment, as for one that does not exist", async () => {
    const routes: [string, string, unknown?][] = [
      ["GET", "/apartments/BER-KRZ-101"],
      ["GET", "/apartments/BER-KRZ-101/calendar"],
      ["GET", "/apartments/BER-KRZ-101/teams"],
      ["GET", "/apartments/BER-KRZ-101/details"],
      ["GET", "/apartments/BER-KRZ-101/access"],
      ["POST", "/apartments/BER-KRZ-101/blocks", { from: "2030-01-01", to: "2030-01-02", reason: "x" }],
      ["DELETE", "/apartments/BER-KRZ-101/blocks/blk_krz101_worktop"],
      ["PATCH", "/apartments/BER-KRZ-101/access", { steps: [{ title: "x", text: "y", code: null }] }],
      ["POST", "/apartments/BER-KRZ-101/access/codes", { which: "door", code: "1111", from: "now", tellGuest: false }],
      ["POST", "/apartments/BER-KRZ-101/access/codes/door/show"],
    ];
    for (const [method, path, body] of routes) {
      const r = await call(method, path, KATRIN, body);
      expect([path, r.status, r.body?.error?.message]).toEqual([path, 404, "No apartment BER-KRZ-101"]);
    }
    // Through her own apartment's code she cannot reach Arbio's block either.
    const viaOwn = await call("DELETE", "/apartments/MUC-SCH-101/blocks/blk_krz101_worktop", KATRIN);
    expect([viaOwn.status, viaOwn.body?.error?.message]).toEqual([404, "No block blk_krz101_worktop"]);
    expect((await orm.em.fork().findOneOrFail(UnitBlockSchema, "blk_krz101_worktop")).removedAt).toBeNull();
    // Her own apartment opens.
    expect((await get("/apartments/MUC-SCH-101", KATRIN)).status).toBe(200);
    // Nothing was shown or changed for her.
    expect(await orm.em.fork().count(AccessLogSchema, { staff: "katrin" })).toBe(0);
  });
});
