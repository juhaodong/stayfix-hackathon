/**
 * The read models of the Teams and Apartments pages. Pure templates and routing first,
 * then GET /teams and GET /apartments on the seeded demo.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { ORGANISATION_ID } from "@stayfix/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attentionOf, ApartmentsService } from "../src/read/apartments.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { teamFor } from "../src/domain/routing.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { teamLine, teamWord } from "../src/read/case-view/sentences.js";
import { TeamsService } from "../src/read/teams.service.js";
import { seedBase } from "../src/seed/base.js";
import { CAST } from "../src/seed/cast.js";
import { seedDemoWithCases } from "./demo-cases.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { BuildingSchema, ManagerSchema, ReservationSchema, UnitSchema } from "../src/entities/index.js";
import { createTeam, createTestOrm, legacyBuilding, services, testReservation, testUnit } from "./db.js";

const EVENING = new Date("2026-11-26T21:50:00Z"); // 22:50 in Berlin
const MORNING = new Date("2026-11-26T08:00:00Z");
const person = (id: string, name: string) => ({ id, name });
const words = (over: Partial<Parameters<typeof teamLine>[0]>) => ({ people: [], leadId: null, onDutyId: null, about: null, partnerName: null, timeZone: "Europe/Berlin", ...over });

describe("a team's sentence and word", () => {
  it("says the design's lines", () => {
    expect(teamLine(words({ people: [person("lena", "Lena Hartmann")], onDutyId: "lena" }), EVENING)).toBe("Lena Hartmann is on tonight.");
    expect(teamLine(words({ people: [person("lena", "Lena Hartmann")], onDutyId: "lena" }), MORNING)).toBe("Lena Hartmann is on today.");
    const pm = [person("jonas", "Jonas Albrecht"), person("sophie", "Sophie Wendt"), person("kowalczyk", "Haustechnik Kowalczyk")];
    expect(teamLine(words({ people: pm, leadId: "jonas" }), EVENING)).toBe("Jonas Albrecht leads. Haustechnik Kowalczyk, Sophie Wendt.");
    expect(teamLine(words({ people: [person("felix", "Felix Brandt")], about: "Calendars, availability, relocations." }), EVENING)).toBe("Felix Brandt. Calendars, availability, relocations.");
    expect(teamLine(words({ people: [person("david", "David Thaler")], partnerName: "Partner Homes" }), EVENING)).toBe("David Thaler. Works for Partner Homes.");
    expect(teamLine(words({}), EVENING)).toBe("Nobody is on this team yet.");
  });

  it("shows the most urgent non-zero count", () => {
    const w = (over: Partial<Parameters<typeof teamWord>[0]>) => teamWord({ guestsWaiting: 0, toPickUp: 0, inProgress: 0, blocked: 0, late: 0, ...over });
    // The design: a guest waiting, blocked and late in red; to pick up bold; the rest quiet.
    expect(w({ guestsWaiting: 1, blocked: 2, toPickUp: 3 })).toEqual({ word: "1 guest waiting", tone: "alert" });
    expect(w({ guestsWaiting: 2 })).toEqual({ word: "2 guests waiting", tone: "alert" });
    expect(w({ blocked: 1, late: 2 })).toEqual({ word: "1 blocked", tone: "alert" });
    expect(w({ late: 2, toPickUp: 1 })).toEqual({ word: "2 late", tone: "alert" });
    expect(w({ toPickUp: 1, inProgress: 4 })).toEqual({ word: "1 to pick up", tone: "strong" });
    expect(w({ inProgress: 4 })).toEqual({ word: "4 in progress", tone: "quiet" });
    expect(w({})).toEqual({ word: "Nothing open", tone: "quiet" });
  });

  it("sends building work to the apartment's team; a partner without one gets the platform's", () => {
    const t = (id: string, kind: string, city: string | null, manager: string) => ({ id, kind, city, manager: { id: manager } });
    const teams = [t("berlin", "property_management", "Berlin", ORGANISATION_ID), t("vienna", "property_management", "Wien", ORGANISATION_ID), t("partner", "property_management", "Wien", "m_partner"), t("comms", "guest_communication", null, ORGANISATION_ID)];
    expect(teamFor(teams, "property_management", "Berlin", ORGANISATION_ID, "building")?.id).toBe("berlin");
    expect(teamFor(teams, "property_management", "Berlin", ORGANISATION_ID, "unit")?.id).toBe("berlin");
    expect(teamFor(teams, "property_management", "Wien", ORGANISATION_ID)?.id).toBe("vienna");
    // A partner's own team takes its apartments' work, the building's too.
    expect(teamFor(teams, "property_management", "Wien", "m_partner", "building")?.id).toBe("partner");
    // Where the partner has no team of that kind, the platform's does it.
    expect(teamFor(teams, "property_management", "Berlin", "m_partner")?.id).toBe("berlin");
    expect(teamFor(teams, "guest_communication", "Wien", "m_partner")?.id).toBe("comms");
  });

  it("colours an apartment's case by the board's reason", () => {
    const since = new Date();
    expect(attentionOf(null)).toBeNull();
    expect(attentionOf({ reason: "blocked", since })).toBe("blocked");
    expect(attentionOf({ reason: "late", since })).toBe("late");
    expect(attentionOf({ reason: "guest_waiting", since })).toBe("waiting");
    expect(attentionOf({ reason: "decision", since })).toBe("waiting");
  });
});

describe("on the seeded demo", () => {
  let orm: MikroORM;
  /** One clock for the whole block: sentences say "at 0:25" or "tomorrow at 0:25" by it. */
  let now: Date;
  const PARTNER = "m_partner";
  const HOFGARTEN = "bld-9582c4544209";
  const katrin = { staffId: "katrin", name: "Katrin Huber" };
  beforeAll(async () => {
    orm = await createTestOrm();
    await seedBase(orm);
    const s = services(orm);
    const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
    await seedDemoWithCases({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle });
    const concierge = { type: "agent", agentId: "concierge" } as const;

    // The lift in Hofgarten Residenz: a team case for the whole building, a technician took it, and the
    // new door sensor costs more than the owner's limit.
    const em = orm.em.fork();
    const hofgarten = (await em.find(UnitSchema, { building: HOFGARTEN }, { orderBy: { idReference: "asc" } })).map((u) => u.id);
    const lift = await s.cases.openTeam({ playbookId: "lift_out_of_order", summary: "Lift out of order", unitId: hofgarten[0]!, wholeBuilding: true }, CAST.katharina);
    const liftJob = await s.tickets.create(
      { caseId: lift.id, title: "Lift out of order", description: "", team: "property_management", scope: { kind: "building", buildingId: HOFGARTEN, unitIds: hofgarten }, priority: "p2", slaMinutes: 480, playbookStep: null, guestFacing: false },
      CAST.katharina,
    );
    await s.tickets.take(liftJob.id, { assignee: CAST.wagner.name }, CAST.wagner);
    await s.owners.estimate(liftJob.id, { amountEur: 640 }, CAST.wagner);
    // A dishwasher nobody has taken at Hofgarten Penthouse (a team case from a loose ticket).
    await s.tickets.create({ caseId: null, title: "Dishwasher leaks", description: "Found at cleaning.", team: "property_management", scope: { kind: "unit", unitId: "unt-f7264edf7620" }, priority: "p3", slaMinutes: 600, playbookStep: null, guestFacing: false }, CAST.katharina);

    // A partner manager with its own apartment, teams and a guest who was locked out last night: the
    // guest is in, the lock still needs a look.
    const kanalblick = await em.findOneOrFail(BuildingSchema, "bld-51c890fc63a9");
    em.create(ManagerSchema, { id: PARTNER, name: "Partner Homes", kind: "third_party" });
    em.create(BuildingSchema, { ...legacyBuilding({ id: "bld-partner00001", name: "Partner House", city: "Berlin", address: "Partnerweg 1, 10115 Berlin", country: "DE" }), property: kanalblick.property.id, cityRef: kanalblick.cityRef!.id, lat: 52.53, lng: 13.38 });
    em.create(UnitSchema, testUnit("unt-partner00001", 0, { idReference: "LST-9901", name: "Partner Flat 1", building: "bld-partner00001", owner: "2fcb089de60880a30459fbe0", manager: PARTNER }));
    em.create(ReservationSchema, testReservation({ id: "rsv-partner0001", unit: "unt-partner00001", guest: "Yuki Tanaka", checkInAt: new Date(Date.now() - 86_400_000), checkOutAt: new Date(Date.now() + 3 * 86_400_000), guests: 4 }));
    await em.flush();
    await createTeam(em, { manager: PARTNER, id: "t_partner_pm", kind: "property_management", name: "Partner Maintenance", city: "Berlin", leadId: "katrin", people: [{ id: "katrin", name: "Katrin Huber" }, { id: "david", name: "David Thaler", type: "Technician" }] });
    await createTeam(em, { manager: PARTNER, id: "t_partner_clean", kind: "cleaning", name: "Partner Cleaning", city: "Berlin", about: "Cleaning between stays, and again when a guest finds it not clean." });
    await em.flush();
    const david = { type: "staff", staffId: "david", name: "David Thaler" } as const;
    const conv = await s.conversations.findOrStart({ reservationId: "rsv-partner0001", channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "The door code isn't working!! We're outside with two kids.", audience: "everyone" }, { type: "guest" });
    const locked = await s.cases.open({ conversationId: conv.id, playbookId: "locked_out", summary: "Keypad rejects code at apartment door" }, concierge);
    const { tickets: opened, guestMessage } = await s.workflow.escalate({ caseId: locked.id, selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false }, concierge);
    await s.conversations.post(conv.id, { role: "agent", text: guestMessage!, audience: "everyone" }, concierge);
    const letIn = opened.find((t) => t.playbookStep === "let_guest_in")!;
    await s.tickets.assign(letIn.id, { assignee: david.name }, david);
    await s.tickets.changeStatus(letIn.id, { to: "in_progress" }, david);
    await s.tickets.changeStatus(letIn.id, { to: "done", reason: "Let them in with the spare key, 00:20" }, david);
    await settle();
    await s.conversations.post(conv.id, { role: "guest", text: "Yes we're in, thank you!", audience: "everyone" }, { type: "guest" });
    await s.workflow.resolve({ caseId: locked.id, guestConfirmed: true }, concierge);
    await settle();
    now = new Date();
  });
  afterAll(async () => {
    await orm?.close();
  });
  const teamsOf = (manager?: string) => new TeamsService(orm.em, new CaseViewService(orm.em, noDocuments)).list({ manager }, now);
  const apartmentsOf = () => new ApartmentsService(orm.em, new JobViewService(orm.em, services(orm).conversations), new CaseViewService(orm.em, noDocuments));
  const isOn = (name: string) => {
    // "tonight" from 18:00 to 06:00 in Berlin, else "today" (the team line's rule): the test reads the same clock.
    const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Europe/Berlin" }).format(now));
    return `${name} is on ${hour >= 18 || hour < 6 ? "tonight" : "today"}.`;
  };

  it("GET /teams: people, a sentence and one word per team", async () => {
    const teams = await teamsOf();
    const by = (name: string) => teams.find((t) => t.name === name)!;
    // The guests whose chat ends on their own line wait once each; Carlos's correction is work to pick up.
    expect(by("Guest Communication")).toMatchObject({ word: "1 to pick up", tone: "strong", onDutyId: CAST.lena.staffId, line: `${isOn("Lena Hartmann")} Aylin Demir, Marek Nowak, Tomás Ribeiro. Answers guests in every channel. Night phone from 23:00.` });
    expect(by("Guest Communication").work).toEqual({ guestsWaiting: 0, toPickUp: 1, inProgress: 1, blocked: 0, late: 0 });
    // Nobody has Anna's boiler yet; Sophie has the smart lock.
    expect(by("Property Management Berlin")).toMatchObject({
      line: `${isOn("Sophie Wendt")} Jonas Albrecht leads. ElektroBlitz Berlin, Haustechnik Kowalczyk. Owners, technicians, cleaning partners and visits in Berlin.`,
      word: "1 to pick up",
      tone: "strong",
      leadId: CAST.jonas.staffId,
    });
    expect(by("Property Management Berlin").work).toEqual({ guestsWaiting: 0, toPickUp: 1, inProgress: 1, blocked: 0, late: 0 });
    // The lift waits for the owner; the dishwasher is to pick up.
    expect(by("Property Management Vienna")).toMatchObject({ word: "1 blocked", tone: "alert", work: { toPickUp: 1, blocked: 1 } });
    expect(by("CleanCrew Berlin")).toMatchObject({ line: "Ana Popescu, Olena Shevchenko. Cleaning partner in Berlin: every departure cleaning." });
    // The guest is in; the keypad itself still needs a look (the locked-out case's repair).
    expect(by("Partner Maintenance")).toMatchObject({ line: "Katrin Huber leads. David Thaler. Works for Partner Homes.", word: "1 to pick up", tone: "strong" });
    // A team without people is said by what it looks after.
    expect(by("Partner Cleaning")).toMatchObject({ line: "Cleaning between stays, and again when a guest finds it not clean. Works for Partner Homes.", word: "Nothing open" });
    expect(by("Central Ops")).toMatchObject({ line: "Felix Brandt leads. Calendars, availability, relocations and the channel listings.", word: "Nothing open" });
    // each row's cases are the ones its board (teamId) lists; never a number over an empty board.
    const cb = new CaseViewService(orm.em, noDocuments);
    for (const t of teams) {
      const b = await cb.board({ scope: "all", teamId: t.id }, { staffId: CAST.lena.staffId, name: CAST.lena.name }, now);
      const openCases = b.needsYou.length + (b.waitingForOthers?.length ?? 0) + b.onTrack.length;
      const counted = t.work.guestsWaiting + t.work.blocked + t.work.toPickUp + t.work.inProgress;
      expect(b.team, t.name).toEqual({ id: t.id, name: t.name });
      expect(counted, t.name).toBeLessThanOrEqual(openCases);
      if (t.word !== "Nothing open") expect(openCases, t.name).toBeGreaterThan(0);
      else expect(openCases, t.name).toBe(0);
    }
    expect(teams.filter((t) => t.line === "Nobody is on this team yet.")).toEqual([]);
    expect(by("Property Management Berlin").people!.map((p) => p.name)).toEqual(["Jonas Albrecht", "Sophie Wendt", "Haustechnik Kowalczyk", "ElektroBlitz Berlin"]);
  });

  it("a partner sees its own teams and the platform's that work for it, with its own work only", async () => {
    const teams = await teamsOf(PARTNER);
    // The platform stands in for the kinds the partner has no team of.
    expect(teams.map((t) => t.name).sort()).toEqual(["Central Ops", "FinOps", "Guest Communication", "Guest Experience", "Partner Cleaning", "Partner Maintenance"]);
    // Anna (Arbio's) is not the partner's guest.
    expect(teams.find((t) => t.name === "Guest Communication")!.work).toEqual({ guestsWaiting: 0, toPickUp: 0, inProgress: 0, blocked: 0, late: 0 });
    expect(teams.find((t) => t.name === "Partner Maintenance")!.word).toBe("1 to pick up");
  });

  it("keeps a closed case with open work on the board: the same work the team counts", async () => {
    const cb = new CaseViewService(orm.em, noDocuments);
    const board = await cb.board({ scope: "all", manager: PARTNER }, katrin, now);
    expect(board.closedToday).toEqual([]);
    // The lock is not due now (U1-12). It stays on the board, not waiting for her.
    expect(board.needsYou).toHaveLength(0);
    const keypad = board.onTrack.find((c) => c.place === "Partner Flat 1")!;
    expect(keypad).toMatchObject({ place: "Partner Flat 1", stage: "confirmed", needsYou: null, word: "Follow-up work" });
    expect(keypad.line).toMatch(/^Yuki confirmed at \d{1,2}:\d\d\. Still open: .+, nobody has taken it yet\.$/);
    // Its panel can still give it out: the callout on the open lock ticket.
    const d = await cb.detail(keypad.caseId, katrin, { team: undefined }, now);
    expect(d).toMatchObject({ status: "Follow-up work", statusTone: "plain", card: { needsYou: null } });
    const lock = d.fix.next[0]!;
    expect(lock.title).toMatch(/lock/i);
    expect(d.fix.callouts).toMatchObject([{ kind: "unassigned", ticketId: lock.ticketId, candidates: [{ name: "David Thaler" }] }]);
    // The steps stay the record of the guest's problem.
    expect(d.fix.steps.map((x) => x.state)).toEqual(["done", "done", "done", "done", "done"]);
    // Without a staff id nobody is asked: it is on track, still on the board.
    const anonymous = await cb.board({ scope: "all", manager: PARTNER }, { staffId: null, name: null }, now);
    expect(anonymous.onTrack.map((c) => c.caseId)).toEqual([keypad.caseId]);
    expect(await cb.detail(keypad.caseId, { staffId: null, name: null }, {}, now)).toMatchObject({ status: "Follow-up work", statusTone: "plain", fix: { callouts: [] } });
  });

  it("GET /apartments: the lift on every apartment of its building, with the case's title and attention", async () => {
    const cb = new CaseViewService(orm.em, noDocuments);
    const apartments = apartmentsOf();
    const list = await apartments.list({}, now);
    const hof = list.filter((a) => a.buildingName === "Hofgarten Residenz");
    expect(hof.length).toBe(3);
    for (const a of hof.filter((x) => x.code !== "LST-7309")) {
      expect(a.openCase).toMatchObject({ title: "Lift out of order", stage: "assigned", attention: "blocked", wholeBuilding: true, line: "The owner has to approve €640 first." });
    }
    // An apartment with a case of its own shows that one.
    expect(list.find((a) => a.code === "LST-7309")!.openCase).toMatchObject({ title: "Dishwasher leaks", stage: "reported", attention: null, wholeBuilding: false });
    // Lena has answered Anna; the smart lock is Sophie's.
    expect(list.find((a) => a.code === "LST-7304")!.openCase).toMatchObject({ title: "Heating not working", attention: null });
    expect(list.find((a) => a.code === "LST-7301")!.openCase).toMatchObject({ attention: null, line: "Sophie has it and has not accepted yet." });
    // Elsewhere nothing.
    expect(list.find((a) => a.code === "LST-7302")!.openCase).toBeNull();

    // The detail's sentence comes from the case's card, the same as the board's at the same time.
    const d = await apartments.detail("LST-7301", {}, now);
    const board = await cb.board({ scope: "all" }, { staffId: null, name: null }, now);
    expect(d.openCase!.line).toBe([...board.needsYou, ...board.onTrack].find((c) => c.caseId === d.openCase!.id)!.line);
  });

  it("filters apartments by manager in the api", async () => {
    const apartments = apartmentsOf();
    const partner = await apartments.list({ manager: PARTNER }, now);
    expect(partner.map((a) => a.code)).toEqual(["LST-9901"]);
    expect(partner.every((a) => a.manager.id === PARTNER)).toBe(true);
    await expect(apartments.detail("LST-9901", { manager: PARTNER }, now)).resolves.toMatchObject({ code: "LST-9901" });
    await expect(apartments.detail("LST-7304", { manager: PARTNER }, now)).rejects.toThrow(/No apartment/);
  });

  it("shows a guest's building-wide problem on the building's apartments, and routes it to the apartment's team", async () => {
    const s = services(orm);
    const before = await teamsOf();
    // The guest in house at Kanalblick Work and Stay (Carlos's Kanalblick Loft has a case of its own).
    const r = await orm.em.fork().findOneOrFail(ReservationSchema, { unit: "unt-467bd4d4d64f", checkInAt: { $lte: now }, checkOutAt: { $gt: now } });
    const conv = await s.conversations.findOrStart({ reservationId: r.id, channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "The lift is stuck on the ground floor.", audience: "everyone" }, { type: "guest" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "lift_out_of_order", summary: "Lift stuck" }, { type: "agent", agentId: "concierge" });
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, { type: "agent", agentId: "concierge" });
    const list = await apartmentsOf().list({}, now);
    // Building-wide work carries the flag on the reporting guest's own apartment; an apartment with a case
    // of its own shows that one.
    expect(list.find((a) => a.code === "LST-7306")!.openCase).toMatchObject({ id: c.id, title: "Lift out of order", wholeBuilding: true });
    expect(list.find((a) => a.code === "LST-7305")!.openCase).toMatchObject({ title: "Told there is a washing machine, but it is out of order", wholeBuilding: false });
    // The playbook's lift ticket is the building's work: Property Management Berlin has it.
    const after = await teamsOf();
    const toPickUp = (ts: typeof before, name: string) => ts.find((t) => t.name === name)!.work!.toPickUp;
    expect(toPickUp(after, "Property Management Berlin")).toBe(toPickUp(before, "Property Management Berlin") + 1);
    expect(toPickUp(after, "Property Management Vienna")).toBe(toPickUp(before, "Property Management Vienna"));
  });

  it("keeps a widened ticket with the team it had", async () => {
    const s = services(orm);
    const em = orm.em.fork();
    const before = await teamsOf();
    const dish = (await s.tickets.list({ status: "open" })).find((t) => t.title.startsWith("Dishwasher leaks"))!;
    await s.tickets.assign(dish.id, { assignee: "Stefan Huber" }, CAST.katharina);
    const units = (await em.find(UnitSchema, { building: HOFGARTEN })).map((u) => u.id);
    await s.tickets.changeScope(dish.id, { scope: { kind: "building", buildingId: HOFGARTEN, unitIds: units }, reason: "Water reached the flat below" }, CAST.katharina);
    const after = await teamsOf();
    const work = (ts: typeof before, name: string) => ts.find((t) => t.name === name)!.work!;
    expect(work(after, "Property Management Vienna")).toMatchObject({ toPickUp: work(before, "Property Management Vienna").toPickUp - 1, inProgress: work(before, "Property Management Vienna").inProgress + 1 });
    expect(work(after, "Property Management Berlin")).toEqual(work(before, "Property Management Berlin"));
    expect((await s.tickets.get(dish.id)).team).toBe("property_management");
  });
});
