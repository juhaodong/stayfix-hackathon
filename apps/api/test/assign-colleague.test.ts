/**
 * A job is given to a colleague by id (the console), or by a name
 * typed as free text (agents) only among the people it may go to: the actor's manager's teams,
 * and on a partner's job the team that owns it. A typo, a name two people share, someone of another
 * manager: refused with "Who is X? Pick a colleague.". Nothing is assigned and nobody is created.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ManagerSchema, PersonSchema, UnitSchema } from "../src/entities/index.js";
import { createTeam, createTestOrm, resetDb, services, legacyUnit } from "./db.js";

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});

const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const pat: Actor = { type: "staff", staffId: "pat", name: "Pat Partner" };
const tomStaff: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };

beforeEach(async () => {
  await resetDb(orm);
  const em = orm.em.fork();
  // An apartment the partner runs, in the same building.
  em.create(UnitSchema, legacyUnit({ id: "u3", code: "U3", name: "Unit u3", building: "b1", owner: "o1", manager: "m_partner", city: "Berlin", floor: 2, bedrooms: 1, maxGuests: 2, access: { type: "keypad", code: "1", instructions: "-" }, wifi: { ssid: "t", password: "t" }, appliances: [], houseRules: [], notes: null }));
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", people: [{ id: "lena", name: "Lena Meyer" }, { id: "tom", name: "Tom Weber" }, { id: "max", name: "Max Weber" }, { id: "max_s", name: "Max Schulz" }] });
  await createTeam(em, { manager: "m_partner", id: "t_pm", kind: "property_management", name: "Partner Maintenance", city: "Berlin", people: [{ id: "pat", name: "Pat Partner" }, { id: "pia", name: "Pia Kurz" }] });
  await em.flush();
});

const job = async (unitId: string, by: Actor = lena) => {
  const s = services(orm);
  const t = await s.tickets.create({ caseId: null, title: "Fix the door", description: "", priority: "p3", slaMinutes: null, playbookStep: null, team: "property_management", scope: { kind: "unit", unitId }, guestFacing: false }, by);
  return { s, t };
};
const staffCount = () => orm.em.fork().count(PersonSchema, {});

describe("giving a job to a colleague", () => {
  it("by id, as the console does", async () => {
    const { s, t } = await job("u1");
    expect(await s.tickets.assign(t.id, { assigneeId: "tom" }, lena)).toMatchObject({ assignee: "Tom Weber", assigneeId: "tom" });
    expect(await s.tickets.assign(t.id, { assigneeId: null }, lena)).toMatchObject({ assignee: null, assigneeId: null });
  });

  it("a typo is refused, and nobody is created", async () => {
    const { s, t } = await job("u1");
    const before = await staffCount();
    await expect(s.tickets.assign(t.id, { assignee: "Tom Webr" }, lena)).rejects.toThrow("Who is Tom Webr? Pick a colleague.");
    expect(await staffCount()).toBe(before);
    expect((await s.tickets.get(t.id)).assignee).toBeNull();
  });

  it("a name two people share is refused; the full name works", async () => {
    const { s, t } = await job("u1");
    await expect(s.tickets.assign(t.id, { assignee: "Max" }, lena)).rejects.toThrow("Who is Max? Pick a colleague.");
    expect((await s.tickets.get(t.id)).assignee).toBeNull();
    expect(await s.tickets.assign(t.id, { assignee: "Max Schulz" }, lena)).toMatchObject({ assigneeId: "max_s" });
  });

  it("someone of another manager is refused, by name and by id", async () => {
    const { s, t } = await job("u1");
    await expect(s.tickets.assign(t.id, { assignee: "Pia Kurz" }, lena)).rejects.toThrow("Who is Pia Kurz? Pick a colleague.");
    await expect(s.tickets.assign(t.id, { assigneeId: "pia" }, lena)).rejects.toThrow("Who is pia? Pick a colleague.");
  });

  it("a partner's person cannot give their job to someone of Arbio; their own team is fine", async () => {
    const { s, t } = await job("u3", pat);
    await expect(s.tickets.assign(t.id, { assignee: "Tom Weber" }, pat)).rejects.toThrow("Who is Tom Weber? Pick a colleague.");
    await expect(s.tickets.assign(t.id, { assigneeId: "tom" }, pat)).rejects.toThrow("Who is tom? Pick a colleague.");
    expect(await s.tickets.assign(t.id, { assignee: "Pia" }, pat)).toMatchObject({ assigneeId: "pia" });
  });

  it("someone on two partners' teams gives a partner's job only within that partner", async () => {
    const em = orm.em.fork();
    em.create(ManagerSchema, { id: "m_other", name: "Other Homes", kind: "third_party" });
    em.create(UnitSchema, legacyUnit({ id: "u4", code: "U4", name: "Unit u4", building: "b1", owner: "o1", manager: "m_other", city: "Berlin", floor: 3, bedrooms: 1, maxGuests: 2, access: { type: "keypad", code: "1", instructions: "-" }, wifi: { ssid: "t", password: "t" }, appliances: [], houseRules: [], notes: null }));
    await createTeam(em, { manager: "m_other", id: "t_om", kind: "property_management", name: "Other Maintenance", city: "Berlin", people: [{ id: "pat", name: "Pat Partner" }, { id: "ola", name: "Ola Berg" }] });
    await em.flush();
    const { s, t } = await job("u3", pat);
    await expect(s.tickets.assign(t.id, { assignee: "Ola Berg" }, pat)).rejects.toThrow("Who is Ola Berg? Pick a colleague.");
    await expect(s.tickets.assign(t.id, { assigneeId: "ola" }, pat)).rejects.toThrow("Who is ola? Pick a colleague.");
    expect(await s.tickets.assign(t.id, { assignee: "Pia Kurz" }, pat)).toMatchObject({ assigneeId: "pia" });
  });

  it("on a partner's job, Arbio's people may also give it to the team that owns it", async () => {
    const { s, t } = await job("u3");
    expect(await s.tickets.assign(t.id, { assignee: "Pia Kurz" }, lena)).toMatchObject({ assigneeId: "pia" });
  });

  it("a person's own name is themself", async () => {
    const { s, t } = await job("u1");
    expect(await s.tickets.take(t.id, { assignee: "Tom Weber" }, tomStaff)).toMatchObject({ assigneeId: "tom", status: "acknowledged" });
  });
});
