import type { MikroORM } from "@mikro-orm/postgresql";
import { ON_THE_WAY_AFTER_MS, ON_THE_WAY_FRESH_MS, ON_THE_WAY_MAX_MS, ORGANISATION_ID, type Actor, type GuestStreamEvent } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { onTheWayDeadline, StaffLocationService } from "../src/domain/staff-location.service.js";
import { BuildingSchema, ReservationSchema, StaffLocationSchema } from "../src/entities/index.js";
import { onTheWayFrom } from "../src/read/on-the-way.js";
import { OwnerPortalService } from "../src/read/owner-portal.service.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { StreamService } from "../src/stream/stream.service.js";
import { createTeam, createTestOrm, resetDb, services, testReservation } from "./db.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const tom = { type: "staff", staffId: "tom", name: "Tom Weber" } as const;
const erik = { type: "staff", staffId: "erik", name: "Erik Lange" } as const;
const NOW = new Date("2026-11-28T10:00:00Z");
const HOME = { lat: 52.5321, lng: 13.3849 };
const TOM_AT = { lat: 52.52, lng: 13.405 };
const ERIK_AT = { lat: 52.4912, lng: 13.4217 };
const MIN = 60_000;
const inHalfAnHour = () => ({ eta: new Date(Date.now() + 30 * MIN).toISOString() });
const wait = { timeout: 5_000, interval: 20 };

describe("what the guest sees of the person coming", () => {
  const job = { id: "tkt_1", status: "acknowledged" as const, eta: new Date(NOW.getTime() + 30 * MIN), team: "property_management" as const, guestFacing: true, assignee: { id: "tom" } };
  const person = { id: "tom", name: "Tom Weber", type: "Employee" as const, shareLocation: true };
  const location = { ...TOM_AT, at: new Date(NOW.getTime() - 30_000), onTheWayTo: "tkt_1", onTheWayUntil: new Date(NOW.getTime() + 90 * MIN) };

  it("is the first name, the role, where they are and how far, after they tapped On my way", () => {
    const v = onTheWayFrom(job, person, location, HOME, NOW)!;
    expect(v).toMatchObject({ firstName: "Tom", role: "technician", position: TOM_AT, destination: HOME, at: location.at.toISOString(), until: location.onTheWayUntil.toISOString() });
    expect(v.distanceM).toBeGreaterThan(1500);
    expect(v.distanceM).toBeLessThan(2500);
  });

  it("names a partner company by its role only, never a word of the company's name", () => {
    expect(onTheWayFrom(job, { ...person, name: "Haustechnik Kowalczyk", type: "Technician" }, location, HOME, NOW)).toMatchObject({ firstName: null, role: "technician" });
  });

  it("is nothing without the tap: a time, an accepted job or being on duty never start it", () => {
    expect(onTheWayFrom(job, person, { ...location, onTheWayTo: null, onTheWayUntil: null }, HOME, NOW)).toBeNull();
  });

  it("is nothing for a tap on another job", () => {
    expect(onTheWayFrom(job, person, { ...location, onTheWayTo: "tkt_2" }, HOME, NOW)).toBeNull();
  });

  it("ends when they arrive, the job is cancelled, done, on hold or given to someone else, or for work done in the chat", () => {
    for (const status of ["in_progress", "cancelled", "done", "blocked", "todo"] as const) expect(onTheWayFrom({ ...job, status }, person, location, HOME, NOW)).toBeNull();
    expect(onTheWayFrom({ ...job, assignee: { id: "erik" } }, person, location, HOME, NOW)).toBeNull();
    expect(onTheWayFrom({ ...job, team: "guest_communication" }, person, location, HOME, NOW)).toBeNull();
  });

  it("ends at the deadline fixed at the tap: an hour after the time they gave then, three hours after the tap at most", () => {
    const tap = NOW;
    expect(onTheWayDeadline(tap, job.eta)).toEqual(new Date(job.eta.getTime() + ON_THE_WAY_AFTER_MS));
    expect(onTheWayDeadline(tap, null)).toEqual(new Date(tap.getTime() + ON_THE_WAY_MAX_MS));
    expect(onTheWayDeadline(tap, new Date(tap.getTime() + 5 * 3_600_000))).toEqual(new Date(tap.getTime() + ON_THE_WAY_MAX_MS));
    const end = location.onTheWayUntil;
    const after = new Date(end.getTime() + 1);
    expect(onTheWayFrom(job, person, { ...location, at: after }, HOME, after)).toBeNull();
  });

  it("is never extended by a later time on the job, and is brought forward by an earlier one", () => {
    const end = location.onTheWayUntil;
    const after = new Date(end.getTime() + MIN);
    const later = { ...job, eta: new Date(after.getTime() + 30 * MIN) };
    expect(onTheWayFrom(later, person, { ...location, at: after }, HOME, after)).toBeNull();
    const earlier = { ...job, eta: new Date(NOW.getTime() - 50 * MIN) };
    expect(onTheWayFrom(earlier, person, location, HOME, NOW)?.until).toBe(new Date(earlier.eta.getTime() + ON_THE_WAY_AFTER_MS).toISOString());
  });

  it("is nothing when they do not share or the position is old", () => {
    expect(onTheWayFrom(job, { ...person, shareLocation: false }, location, HOME, NOW)).toBeNull();
    expect(onTheWayFrom(job, person, { ...location, at: new Date(NOW.getTime() - ON_THE_WAY_FRESH_MS - 1) }, HOME, NOW)).toBeNull();
    expect(onTheWayFrom(job, person, null, HOME, NOW)).toBeNull();
    expect(onTheWayFrom(job, person, location, null, NOW)).toBeNull();
  });
});

describe("the guest's stream", () => {
  let orm: MikroORM;
  beforeAll(async () => {
    orm = await createTestOrm();
  });
  afterAll(async () => {
    await orm?.close();
  });
  beforeEach(async () => {
    await resetDb(orm);
    const em = orm.em.fork();
    await createTeam(em, { manager: ORGANISATION_ID, id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
    await createTeam(em, { manager: ORGANISATION_ID, id: "t_m", kind: "property_management", name: "Property Management Berlin", city: "Berlin", people: [{ id: tom.staffId, name: tom.name }, { id: erik.staffId, name: erik.name }] });
    await em.nativeUpdate(BuildingSchema, { id: "b1" }, HOME);
    const day = 86_400_000;
    em.create(ReservationSchema, testReservation({ id: "r2", externalId: "R-2", unit: "u2", guest: "Mei Other", email: "mei@example.com", checkInAt: new Date(Date.now() - day), checkOutAt: new Date(Date.now() + 2 * day), guests: 1 }));
    await em.flush();
  });

  async function noHotWater(reservationId: string) {
    const s = services(orm);
    const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
    const conv = await s.conversations.findOrStart({ reservationId, channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "No hot water in the shower.", audience: "everyone" }, { type: "guest" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
    await settle();
    const repair = (await s.tickets.list({ caseId: c.id })).find((t) => t.guestFacing && t.team === "property_management")!;
    const locations = new StaffLocationService(orm.em, s.emitter);
    const streams = new StreamService(s.emitter, orm.em, s.workflow, s.cases, s.conversations);
    return { s, settle, conv, repair, locations, streams };
  }
  type World = Awaited<ReturnType<typeof noHotWater>>;

  /** Accepted with a time, sharing on, a fresh position: everything but the tap. */
  async function accepted(w: World, who: typeof tom | typeof erik, at = TOM_AT) {
    await w.locations.setSharing(who.staffId, { on: true });
    await w.s.tickets.assign(w.repair.id, { assigneeId: who.staffId }, who);
    await w.s.tickets.changeStatus(w.repair.id, { to: "acknowledged" }, who);
    await w.s.tickets.setEta(w.repair.id, inHalfAnHour(), who);
    await w.settle();
    await w.locations.report(who.staffId, at);
  }

  const shown = async (w: World, conversationId = w.conv.id) => (await w.streams.guestSnapshot(conversationId)).case?.onTheWay ?? null;

  it("shows nothing for an accepted job with a time, sharing on and on duty, until they tap On my way", async () => {
    const w = await noHotWater("r1");
    const seen: GuestStreamEvent[] = [];
    const sub = w.streams.guest$(w.conv.id).subscribe((e) => seen.push(e));
    await accepted(w, tom);
    expect((await w.locations.mine(tom.staffId)).onTheWay).toBe(false);
    expect(await shown(w)).toBeNull();

    await w.locations.startOnTheWay(tom.staffId, w.repair.key);
    await w.locations.report(tom.staffId, TOM_AT);
    expect(await w.locations.mine(tom.staffId)).toMatchObject({ onTheWay: true, onTheWayTo: w.repair.id });
    await vi.waitFor(() => expect(seen.findLast((e) => e.type === "on_the_way")).toMatchObject({ onTheWay: { firstName: "Tom", role: "technician", position: TOM_AT } }), wait);
    expect(await shown(w)).toMatchObject({ firstName: "Tom" });
    expect(seen.filter((e) => e.type === "on_the_way" && e.onTheWay).length).toBeGreaterThan(0);
    sub.unsubscribe();
  });

  it("stops when they arrive and start the work, and does not come back on its own", async () => {
    const w = await noHotWater("r1");
    await accepted(w, tom);
    await w.locations.startOnTheWay(tom.staffId, w.repair.key);
    const seen: GuestStreamEvent[] = [];
    const sub = w.streams.guest$(w.conv.id).subscribe((e) => seen.push(e));
    await w.s.tickets.changeStatus(w.repair.id, { to: "in_progress" }, tom);
    await w.settle(300);
    await vi.waitFor(() => expect(seen.findLast((e) => e.type === "case")).toMatchObject({ case: { onTheWay: null } }), wait);
    await vi.waitFor(async () => expect((await orm.em.fork().findOneOrFail(StaffLocationSchema, { person: tom.staffId })).onTheWayTo).toBeNull(), wait);
    expect(await w.locations.mine(tom.staffId)).toMatchObject({ onTheWay: false, onTheWayTo: null });
    sub.unsubscribe();
  });

  it("stops when the job is cancelled", async () => {
    const w = await noHotWater("r1");
    await accepted(w, tom);
    await w.locations.startOnTheWay(tom.staffId, w.repair.key);
    expect(await shown(w)).not.toBeNull();
    await w.s.tickets.changeStatus(w.repair.id, { to: "cancelled", reason: "Fixed by the guest" }, tom);
    await w.settle(300);
    expect(await shown(w)).toBeNull();
  });

  it("stops when the job is given to someone else", async () => {
    const w = await noHotWater("r1");
    await accepted(w, tom);
    await w.locations.startOnTheWay(tom.staffId, w.repair.key);
    await w.s.tickets.assign(w.repair.id, { assigneeId: erik.staffId }, tom);
    await w.settle(300);
    expect(await shown(w)).toBeNull();
    expect((await w.locations.mine(tom.staffId)).onTheWay).toBe(false);
  });

  it("stops when they stop sharing, and the position is gone", async () => {
    const w = await noHotWater("r1");
    await accepted(w, tom);
    await w.locations.startOnTheWay(tom.staffId, w.repair.key);
    const seen: GuestStreamEvent[] = [];
    const sub = w.streams.guest$(w.conv.id).subscribe((e) => seen.push(e));
    await w.locations.setSharing(tom.staffId, { on: false });
    await vi.waitFor(() => expect(seen.findLast((e) => e.type === "on_the_way")).toMatchObject({ onTheWay: null }), wait);
    expect(await orm.em.fork().count(StaffLocationSchema, { person: tom.staffId })).toBe(0);
    await w.locations.setSharing(tom.staffId, { on: true });
    await w.locations.report(tom.staffId, TOM_AT);
    expect(await shown(w)).toBeNull();
    sub.unsubscribe();
  });

  it("stays ended once its time ran out, even when the time on the job is pushed later before anything cleans it", async () => {
    const w = await noHotWater("r1");
    await accepted(w, tom);
    await w.locations.startOnTheWay(tom.staffId, w.repair.key);
    await orm.em.fork().nativeUpdate(StaffLocationSchema, { person: tom.staffId }, { onTheWayUntil: new Date(Date.now() - MIN) });
    await w.s.tickets.setEta(w.repair.id, { eta: new Date(Date.now() + 2 * 3_600_000).toISOString() }, tom);
    await w.settle();
    await w.locations.report(tom.staffId, TOM_AT);
    expect(await shown(w)).toBeNull();
    expect((await w.locations.mine(tom.staffId)).onTheWay).toBe(false);
    await w.locations.startOnTheWay(tom.staffId, w.repair.key);
    expect(await shown(w)).toMatchObject({ firstName: "Tom" });
  });

  it("ends for good when its time runs out: a new time later does not start it again", async () => {
    const w = await noHotWater("r1");
    await accepted(w, tom);
    await w.locations.startOnTheWay(tom.staffId, w.repair.key);
    const seen: GuestStreamEvent[] = [];
    const sub = w.streams.guest$(w.conv.id).subscribe((e) => seen.push(e));
    const later = new Date(Date.now() + ON_THE_WAY_MAX_MS + MIN);
    await w.locations.dropOffDuty(later);
    await vi.waitFor(() => expect(seen.findLast((e) => e.type === "on_the_way")).toMatchObject({ onTheWay: null }), wait);
    expect((await orm.em.fork().findOneOrFail(StaffLocationSchema, { person: tom.staffId })).onTheWayTo).toBeNull();
    await w.s.tickets.setEta(w.repair.id, inHalfAnHour(), tom);
    await w.settle();
    await w.locations.report(tom.staffId, TOM_AT);
    expect(await shown(w)).toBeNull();
    sub.unsubscribe();
  });

  it("refuses the tap for a job that is not theirs, not accepted, or while sharing is off", async () => {
    const w = await noHotWater("r1");
    await expect(w.locations.startOnTheWay(tom.staffId, w.repair.key)).rejects.toThrow("Location sharing is off");
    await w.locations.setSharing(tom.staffId, { on: true });
    await expect(w.locations.startOnTheWay(tom.staffId, w.repair.key)).rejects.toThrow("is not yours");
    await w.s.tickets.assign(w.repair.id, { assigneeId: tom.staffId }, tom);
    await expect(w.locations.startOnTheWay(tom.staffId, w.repair.key)).rejects.toThrow("Accept");
  });

  it("never shows Anna where Tom is while he is on his way to another guest's job", async () => {
    const anna = await noHotWater("r1");
    const mei = await noHotWater("r2");
    await accepted(anna, tom);
    await mei.s.tickets.assign(mei.repair.id, { assigneeId: tom.staffId }, tom);
    await mei.s.tickets.changeStatus(mei.repair.id, { to: "acknowledged" }, tom);
    await mei.settle();
    await mei.locations.startOnTheWay(tom.staffId, mei.repair.key);
    const seen: GuestStreamEvent[] = [];
    const sub = anna.streams.guest$(anna.conv.id).subscribe((e) => seen.push(e));
    await anna.locations.report(tom.staffId, TOM_AT);
    await anna.settle(300);
    sub.unsubscribe();
    expect(seen.filter((e) => e.type === "on_the_way").every((e) => e.type === "on_the_way" && e.onTheWay === null)).toBe(true);
    expect(await shown(anna)).toBeNull();
    expect(await shown(mei)).toMatchObject({ firstName: "Tom" });
  });

  it("never tells a guest where another guest's technician is", async () => {
    const anna = await noHotWater("r1");
    const mei = await noHotWater("r2");
    await accepted(anna, tom);
    await accepted(mei, erik, ERIK_AT);
    await anna.locations.startOnTheWay(tom.staffId, anna.repair.key);
    await mei.locations.startOnTheWay(erik.staffId, mei.repair.key);
    const seen: GuestStreamEvent[] = [];
    const sub = anna.streams.guest$(anna.conv.id).subscribe((e) => seen.push(e));
    await anna.locations.report(erik.staffId, ERIK_AT);
    await anna.locations.report(tom.staffId, TOM_AT);
    await vi.waitFor(() => expect(seen.some((e) => e.type === "on_the_way")).toBe(true), wait);
    await anna.settle(200);
    sub.unsubscribe();
    const annaSees = JSON.stringify([seen, await anna.streams.guestSnapshot(anna.conv.id)]);
    expect(annaSees).not.toContain("Erik");
    expect(annaSees).not.toContain(String(ERIK_AT.lng));
    expect(annaSees).not.toContain("13.422");
    expect(seen.filter((e) => e.type === "on_the_way").every((e) => e.type === "on_the_way" && e.onTheWay?.firstName === "Tom")).toBe(true);
    expect(await shown(mei)).toMatchObject({ firstName: "Erik", position: { lat: 52.491, lng: 13.422 } });
  });

  it("is nobody's to see but that guest's: not the owner's, not a guest without a case", async () => {
    const w = await noHotWater("r1");
    await accepted(w, tom);
    await w.locations.startOnTheWay(tom.staffId, w.repair.key);
    const owner = JSON.stringify(await new OwnerPortalService(orm.em).overview("o1"));
    expect(owner).not.toContain(String(TOM_AT.lat));
    expect(owner).not.toContain("onTheWay");

    const quiet = await w.s.conversations.findOrStart({ reservationId: "r2", channel: "app_chat" });
    const seen: GuestStreamEvent[] = [];
    const sub = w.streams.guest$(quiet.id).subscribe((e) => seen.push(e));
    await w.locations.report(tom.staffId, TOM_AT);
    await w.settle(200);
    sub.unsubscribe();
    expect(seen.filter((e) => e.type === "on_the_way")).toEqual([]);
    expect((await w.streams.guestSnapshot(quiet.id)).case).toBeNull();
  });

  it("reads no guest stream's case for a position of a colleague with no guest job", async () => {
    const w = await noHotWater("r1");
    await w.locations.setSharing(erik.staffId, { on: true });
    const subs = [w.streams.guest$(w.conv.id).subscribe(() => undefined), w.streams.guest$(w.conv.id).subscribe(() => undefined)];
    const danger = vi.spyOn(w.s.cases, "openDangerOf");
    const latest = vi.spyOn(w.s.cases, "latestCaseOf");
    await w.locations.report(erik.staffId, ERIK_AT);
    await w.settle(100);
    for (const sub of subs) sub.unsubscribe();
    expect(danger).not.toHaveBeenCalled();
    expect(latest).not.toHaveBeenCalled();
  });
});
