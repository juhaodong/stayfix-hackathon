/**
 * The apartments API on the demo seed, over http. The list by city and the city picker,
 * one apartment's page and its tabs, blocked days, the steps of getting in, and the codes: a Show is
 * logged and returns the code to the colleague only; a change is logged and never carries the code into
 * an event or a log row. A partner's person (Petra) gets 404 on every route of an Arbio apartment.
 */
import { MikroOrmModule } from "@mikro-orm/nestjs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { Module, type INestApplication } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { currentSecret } from "../src/domain/access-codes.js";
import { fillCodeSlots, stayCodesOf } from "../src/domain/code-slots.js";
import { DomainModule } from "../src/domain/domain.module.js";
import { AccessLogSchema, EventSchema, ManagerSchema, MessageSchema, ReservationSchema, TicketSchema, UnitBlockSchema, UnitSchema } from "../src/entities/index.js";
import { AccessModule } from "../src/http/access.js";
import { HTTP_GLOBALS } from "../src/app.module.js";
import { ApartmentsController } from "../src/http/apartments.controller.js";
import config from "../src/mikro-orm.config.js";
import { ReadModule } from "../src/read/read.module.js";
import { seedBase } from "../src/seed/base.js";
import { seedDemo } from "../src/seed/demo.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTeam, createTestOrm, services } from "./db.js";

const PETRA = { "x-staff-id": "petra", "x-staff-name": "Petra Brandl" };
const LENA = { "x-staff-id": "80204b2637f39f058f9823c3", "x-staff-name": "Lena Hartmann" };
const JONAS = { "x-staff-id": "8f743b3dd2a2a18bd68c8663", "x-staff-name": "Jonas Albrecht" };
const SOPHIE = "ee1603d1d91df0af67ac0065";
const APT = "LST-7306";
const APT_ID = "unt-467bd4d4d64f";
const NEIGHBOUR = "LST-7305";
const PARTNER_APT = "LST-7310";
const KANALBLICK = "bld-51c890fc63a9";
const DAY = 86_400_000;
const localDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(d);
let buildingJob: string;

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
  // A partner manager running Stadtbahn Studio with its own team, and the blocked days of two Arbio apartments.
  const em = orm.em.fork();
  em.create(ManagerSchema, { id: "m_partner", name: "Partner Homes", kind: "third_party" });
  await em.flush();
  await createTeam(em, { manager: "m_partner", id: "t_partner_wien", kind: "property_management", name: "Partner Homes Wien", city: "Wien", people: [{ id: "petra", name: "Petra Brandl" }], leadId: "petra" });
  await em.nativeUpdate(UnitSchema, { idReference: PARTNER_APT }, { manager: "m_partner" });
  const now = Date.now();
  em.create(UnitBlockSchema, { id: "blk_7306_worktop", unit: APT_ID, fromDay: localDay(new Date(now + 10 * DAY)), toDay: localDay(new Date(now + 11 * DAY)), reason: "New kitchen worktop", by: JONAS["x-staff-id"], createdAt: new Date(), removedAt: null });
  em.create(UnitBlockSchema, { id: "blk_7305_water", unit: "unt-01c572fed84c", fromDay: localDay(new Date(now)), toDay: localDay(new Date(now + 3 * DAY)), reason: "Water damage: drying and painting", by: JONAS["x-staff-id"], createdAt: new Date(), removedAt: null });
  // The washing machine serviced 353 days ago, every 12 months: due in 12 days.
  const apt = await em.findOneOrFail(UnitSchema, APT_ID);
  apt.equipmentAndAmenities = apt.equipmentAndAmenities.map((e) => (e.name === "Washing machine" ? { ...e, fields: { ...e.fields, lastServicedAt: new Date(now - 353 * DAY).toISOString(), servicedBy: "Waschtechnik Neukölln", serviceEveryMonths: 12 } } : e));
  await em.flush();
  const jonas = { type: "staff" as const, staffId: JONAS["x-staff-id"], name: JONAS["x-staff-name"] };
  const job = await s.tickets.create(
    { caseId: null, title: "Repair the building door's keypad", description: "", team: "property_management", scope: { kind: "building", buildingId: KANALBLICK, unitIds: ["unt-01c572fed84c", APT_ID] }, priority: "p2", slaMinutes: null, playbookStep: null, guestFacing: false },
    jonas,
    undefined,
    { dueAt: new Date(now + DAY) },
  );
  await s.tickets.assign(job.id, { assigneeId: SOPHIE }, jonas);
  buildingJob = job.id;
  class TestApp {}
  Module({
    imports: [MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }), EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }), DomainModule, AccessModule, ReadModule],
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
  it("the cities a viewer may see, with counts; Petra only Wien", async () => {
    const lena = (await get("/apartments/cities", LENA)).body as unknown as { city: string; apartments: number; mine: boolean }[];
    expect(lena.map((c) => [c.city, c.apartments])).toEqual([
      ["Berlin", 24],
      ["Wien", 6],
    ]);
    expect(lena.filter((c) => c.mine).map((c) => c.city)).toEqual(["Berlin"]);
    const petra = (await get("/apartments/cities", PETRA)).body as unknown as { city: string; apartments: number; mine: boolean }[];
    expect(petra.map((c) => [c.city, c.apartments, c.mine])).toEqual([["Wien", 1, true]]);
  });

  it("one city's rows by address, with the nights, the owner, who is on duty and the open case", async () => {
    const rows = (await get("/apartments?city=Berlin", JONAS)).body as unknown as any[];
    // The pack's six and the eighteen Berlin demo apartments kept free for new guests.
    expect(rows).toHaveLength(24);
    expect([...new Set(rows.map((r) => r.address.street))]).toEqual(["Akazienstraße 22", "Am Kanalbogen 7", "Bergmannstraße 61", "Bremer Straße 54", "Grolmanstraße 41", "Lindenhofer Straße 38", "Wühlischstraße 31"]);
    const row = rows.find((r) => r.code === APT);
    expect(row).toMatchObject({ bedrooms: 1, sleeps: 2, address: { postcode: "12047", district: "Neukölln", floor: 0 }, owner: { name: "Mehmet Aksoy", approvalLimitEur: 300 }, staying: { guest: "Henrik L." } });
    expect(row.nights).toHaveLength(7);
    // On duty by onDutyOf: the teams' people on duty (Sophie, Lena) and anyone with a job in hand.
    expect(row.managedBy.onDuty.map((p: { name: string }) => p.name)).toEqual(expect.arrayContaining(["Sophie Wendt", "Lena Hartmann"]));
    // Kanalblick Loft is out of use for the first nights.
    expect(rows.find((r) => r.code === NEIGHBOUR).nights[0].state).toBe("out");
    // The washing machine's service (in 12 days) is not within the next 7.
    expect(row.maintenance.titles.every((t: string) => !/Washing machine service/.test(t))).toBe(true);
    // Without a city: the viewer's own (Jonas is in Berlin).
    expect(((await get("/apartments", JONAS)).body as unknown as any[]).map((r) => r.city)).toEqual(Array(24).fill("Berlin"));
    // Petra asking for Berlin gets nothing of Arbio's.
    expect((await get("/apartments?city=Berlin", PETRA)).body).toEqual([]);
  });
});

describe("one apartment", () => {
  it("the page: header, facts and Now", async () => {
    const v = (await get(`/apartments/${APT}`, JONAS)).body;
    expect(v).toMatchObject({
      code: APT,
      lead: "Kanalblick Work and Stay · Am Kanalbogen 7, 12047 Berlin, floor 0 · 1 bedroom, sleeps 2 · Managed by Arbio",
      status: { word: "Guest here now", tone: "open" },
      facts: { owner: "Mehmet Aksoy · OK needed above €300", gettingIn: "Building door, Key box, Apartment door", wifi: "KB12-5G · AVM FRITZ!Box 5590 Fiber" },
      now: { staying: { person: { name: "Henrik Lund" }, guests: 1 }, next: { person: { name: "Robert Kline" } } },
    });
    expect(v.now.staying.line).toMatch(/^\d+ \w+ to \w{3} \d+ \w+, checks out \d\d:\d\d · Direct · business$/);
    expect(JSON.stringify(v)).not.toMatch(/4471|8852|Kanal-7419-Blick/);
  });

  it("the calendar: the stays by night, the blocked days, the washing machine's service", async () => {
    const c = (await get(`/apartments/${APT}/calendar`, JONAS)).body;
    expect(c.weeks).toBe(5);
    expect(c.stays.map((s: { label: string; state: string }) => [s.label, s.state])).toEqual(expect.arrayContaining([["Henrik Lund · 1 guest", "here"], ["Robert Kline · 2 guests", "coming"], ["Mei Tanaka · 2 guests", "coming"]]));
    expect(c.blocks.map((b: { reason: string }) => b.reason)).toEqual(["New kitchen worktop"]);
    expect(c.items.find((i: { label: string }) => i.label === "Washing machine service")).toMatchObject({ kind: "maintenance", time: "09:00", weekLine: "Waschtechnik Neukölln" });
  });

  it("a building-wide job is its team's on the apartment pages, as routing has it (the keypad of Kanalblick's building door)", async () => {
    const job = await orm.em.fork().findOneOrFail(TicketSchema, buildingJob);
    expect(job.scope.kind).toBe("building");
    for (const code of [APT, NEIGHBOUR]) {
      const c = (await get(`/apartments/${code}/calendar`, JONAS)).body;
      const item = c.items.find((i: { id: string }) => i.id === buildingJob);
      expect(item?.detail.who).toMatchObject({ person: { name: "Sophie Wendt" }, team: "Property Management Berlin" });
    }
    const t = (await get(`/apartments/${APT}/teams`, JONAS)).body;
    expect(t.teams.find((x: { name: string }) => x.name === "Property Management Berlin")?.open).toMatchObject({ word: expect.stringMatching(/open|to pick up|today/) });
  });

  it("the teams: lead, who is on duty, people; Jonas leads Property Management Berlin, Sophie is on duty", async () => {
    const t = (await get(`/apartments/${APT}/teams`, JONAS)).body;
    expect(t.managedBy).toBe("Managed by Arbio, Berlin");
    const pm = t.teams.find((x: { name: string }) => x.name === "Property Management Berlin");
    expect(pm).toMatchObject({ lead: { name: "Jonas Albrecht" }, onDuty: { person: { name: "Sophie Wendt" } } });
    expect(pm.people.map((p: { name: string }) => p.name)).toEqual(["Jonas Albrecht", "Sophie Wendt", "Haustechnik Kowalczyk", "ElektroBlitz Berlin"]);
    expect(t.teams.map((x: { name: string }) => x.name)).toEqual(["Property Management Berlin", "CleanCrew Berlin", "Guest Communication"]);
  });

  it("the details and the access tab: neighbours, the owner, steps, codes only as labels", async () => {
    const d = (await get(`/apartments/${APT}/details`, JONAS)).body;
    expect(d.location).toMatchObject({ address: "Am Kanalbogen 7, 12047 Berlin · Neukölln", sameBuilding: [NEIGHBOUR, "LST-7355", "LST-7356", "LST-7357", "LST-7358"], sameBuildingLine: "· all Mehmet Aksoy" });
    expect(d.owner).toMatchObject({ name: "Mehmet Aksoy", contact: "m.aksoy@aksoy-invest.example" });
    expect(d.appliances.find((a: { name: string }) => a.name === "Washing machine")).toMatchObject({ model: "Beko WTV 8636 XS", service: expect.stringMatching(/^Service due \d+ \w+$/) });
    const a = (await get(`/apartments/${APT}/access`, JONAS)).body;
    expect(a.steps.map((s: { title: string; code: { which: string } | null }) => [s.title, s.code?.which ?? null])).toEqual([
      ["Building door", "door"],
      ["Key box", "keybox"],
      ["Apartment door", null],
    ]);
    expect(JSON.stringify([d, a])).not.toMatch(/4471|8852|Kanal-7419-Blick/);
  });
});

describe("commands", () => {
  it("Show: logged with who asked, returned only to them, masked again after 30 s; no code in events or logs", async () => {
    const shown = await call("POST", `/apartments/${APT}/access/codes/door/show`, LENA);
    expect(shown.status).toBe(201);
    expect(shown.body).toMatchObject({ which: "door", value: "4471" });
    expect(Date.parse(shown.body.until) - Date.parse(shown.body.shownAt)).toBe(30_000);
    const em = orm.em.fork();
    const log = await em.find(AccessLogSchema, { kind: "shown" }, { populate: ["staff"] });
    expect(log.map((l) => [l.which, l.staff?.id, l.detail])).toEqual([["door", LENA["x-staff-id"], "The door code was shown to Lena Hartmann."]]);
    // The same Idempotency-Key twice still reaches the route twice: every Show is logged.
    for (let i = 0; i < 2; i++) {
      const r = await fetch(`${base}/apartments/${NEIGHBOUR}/access/codes/door/show`, { method: "POST", headers: { ...LENA, "idempotency-key": "show-twice" } });
      expect(r.status).toBe(201);
    }
    expect(await orm.em.fork().count(AccessLogSchema, { kind: "shown", unit: "unt-01c572fed84c" })).toBe(2);
    // A guest or an owner cannot: without a colleague's id the route is not there.
    expect((await call("POST", `/apartments/${APT}/access/codes/door/show`, {})).status).toBe(401);
    expect((await call("POST", `/apartments/${APT}/access/codes/nope/show`, LENA)).status).toBe(400);
  });

  it("Change now and tell the guest: the code changes, Fixie posts it in the chat, the log says who; no event carries it", async () => {
    const r = await call("POST", `/apartments/${APT}/access/codes`, JONAS, { which: "door", code: "246810", from: "now", tellGuest: true });
    expect(r.status).toBe(201);
    const em = orm.em.fork();
    expect(await currentSecret(em, APT_ID, "door")).toBe("246810");
    const msg = await em.findOneOrFail(MessageSchema, { text: { $like: "%has changed%" } });
    expect(msg.text).toBe("Henrik, the door code has changed. The new one is **[door code]**.");
    expect(fillCodeSlots(msg.text, await stayCodesOf(em, msg.conversation.id))).toBe("Henrik, the door code has changed. The new one is **246810**.");
    expect(JSON.stringify(await em.find(MessageSchema, {}, { fields: ["text", "filledValues"] }))).not.toContain("246810");
    const changed = await em.find(AccessLogSchema, { kind: "changed" }, { populate: ["staff"] });
    expect(changed.map((l) => [l.staff?.id, l.detail])).toEqual([[JONAS["x-staff-id"], "The door code was changed by Jonas Albrecht, from now."]]);
    const text = JSON.stringify([(await em.find(EventSchema, {})).map((e) => e.payload), (await em.find(AccessLogSchema, {})).map((l) => l.detail)]);
    expect(text).not.toMatch(/(?<![0-9a-f])(246810|4471)(?![0-9a-f])/);
    expect((await em.find(EventSchema, { type: "unit.changed" })).map((e) => e.payload)).toEqual(expect.arrayContaining([expect.objectContaining({ change: "access_code", which: "door", unitId: APT_ID })]));
  });

  it("Change at the next turnover: the guest in house keeps theirs until they leave", async () => {
    await call("POST", `/apartments/${APT}/access/codes`, JONAS, { which: "keybox", code: "8080", from: "next_turnover", tellGuest: false });
    const em = orm.em.fork();
    const henrik = await em.findOneOrFail(ReservationSchema, "rsv-c3c3c18f9dec");
    expect(await currentSecret(em, APT_ID, "keybox")).toBe("8852");
    expect(await currentSecret(em, APT_ID, "keybox", new Date(henrik.checkOutAt.getTime() + 3_600_000))).toBe("8080");
  });

  it("blocked days: added, shown on the nights, removed", async () => {
    const today = localDay(new Date());
    const made = await call("POST", "/apartments/LST-7302/blocks", JONAS, { from: today, to: today, reason: "Painting" });
    expect(made.status).toBe(201);
    const row = ((await get("/apartments?city=Berlin", JONAS)).body as unknown as any[]).find((r) => r.code === "LST-7302");
    expect(row.nights[0].state).toBe("out");
    expect((await call("DELETE", `/apartments/LST-7302/blocks/${made.body.id}`, JONAS)).status).toBe(204);
    expect((await orm.em.fork().findOneOrFail(UnitBlockSchema, made.body.id)).removedAt).not.toBeNull();
    expect((await call("POST", "/apartments/LST-7302/blocks", JONAS, { from: today, to: "2020-01-01", reason: "x" })).status).toBe(400);
  });

  it("the steps of getting in: edited, logged", async () => {
    const steps = [{ title: "Street door", text: "Type the code and press #.", code: "door" }];
    expect((await call("PATCH", `/apartments/${NEIGHBOUR}/access`, JONAS, { steps })).status).toBe(204);
    // The apartment's own steps are replaced; the building's and the property's stay as they are.
    const titles = ((await get(`/apartments/${NEIGHBOUR}/access`, JONAS)).body.steps as { title: string }[]).map((s) => s.title);
    expect(titles).toContain("Street door");
    expect(titles).not.toContain("Apartment door");
    expect(titles).toEqual(expect.arrayContaining(["Building door", "Key box"]));
    expect((await orm.em.fork().find(AccessLogSchema, { kind: "steps_edited" })).map((l) => l.detail)).toEqual(["The steps of getting in were edited by Jonas Albrecht."]);
  });
});

describe("a partner's person", () => {
  it("gets 404 on every route of an Arbio apartment, as for one that does not exist", async () => {
    const routes: [string, string, unknown?][] = [
      ["GET", `/apartments/${APT}`],
      ["GET", `/apartments/${APT}/calendar`],
      ["GET", `/apartments/${APT}/teams`],
      ["GET", `/apartments/${APT}/details`],
      ["GET", `/apartments/${APT}/access`],
      ["POST", `/apartments/${APT}/blocks`, { from: "2030-01-01", to: "2030-01-02", reason: "x" }],
      ["DELETE", `/apartments/${APT}/blocks/blk_7306_worktop`],
      ["PATCH", `/apartments/${APT}/access`, { steps: [{ title: "x", text: "y", code: null }] }],
      ["POST", `/apartments/${APT}/access/codes`, { which: "door", code: "1111", from: "now", tellGuest: false }],
      ["POST", `/apartments/${APT}/access/codes/door/show`],
    ];
    for (const [method, path, body] of routes) {
      const r = await call(method, path, PETRA, body);
      expect([path, r.status, r.body?.error?.message]).toEqual([path, 404, `No apartment ${APT}`]);
    }
    // Through her own apartment's code she cannot reach Arbio's block either.
    const viaOwn = await call("DELETE", `/apartments/${PARTNER_APT}/blocks/blk_7306_worktop`, PETRA);
    expect([viaOwn.status, viaOwn.body?.error?.message]).toEqual([404, "No block blk_7306_worktop"]);
    expect((await orm.em.fork().findOneOrFail(UnitBlockSchema, "blk_7306_worktop")).removedAt).toBeNull();
    // Her own apartment opens.
    expect((await get(`/apartments/${PARTNER_APT}`, PETRA)).status).toBe(200);
    // Nothing was shown or changed for her.
    expect(await orm.em.fork().count(AccessLogSchema, { staff: "petra" })).toBe(0);
  });
});
