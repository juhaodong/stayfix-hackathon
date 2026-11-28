/**
 * The read models of the Teams and Apartments pages. Pure templates and routing first,
 * then GET /teams and GET /apartments on the seeded demo.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attentionOf, ApartmentsService } from "../src/read/apartments.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { teamFor } from "../src/domain/routing.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { teamLine, teamWord } from "../src/read/case-view/sentences.js";
import { TeamsService } from "../src/read/teams.service.js";
import { seedBase } from "../src/seed/base.js";
import { seedDemo } from "../src/seed/demo.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { ReservationSchema, UnitSchema } from "../src/entities/index.js";
import { createTestOrm, services } from "./db.js";

const EVENING = new Date("2026-11-26T21:50:00Z"); // 22:50 in Berlin
const MORNING = new Date("2026-11-26T08:00:00Z");
const person = (id: string, name: string) => ({ id, name });
const words = (over: Partial<Parameters<typeof teamLine>[0]>) => ({ people: [], leadId: null, onDutyId: null, about: null, partnerName: null, timeZone: "Europe/Berlin", ...over });

describe("a team's sentence and word", () => {
  it("says the design's lines", () => {
    expect(teamLine(words({ people: [person("lena", "Lena Meyer")], onDutyId: "lena" }), EVENING)).toBe("Lena Meyer is on tonight.");
    expect(teamLine(words({ people: [person("lena", "Lena Meyer")], onDutyId: "lena" }), MORNING)).toBe("Lena Meyer is on today.");
    const maint = [person("jonas", "Jonas Becker"), person("tom", "Tom Weber"), person("hannes", "Hannes Haas")];
    expect(teamLine(words({ people: maint, leadId: "jonas" }), EVENING)).toBe("Jonas Becker leads. Hannes Haas, Tom Weber.");
    expect(teamLine(words({ people: [person("erik", "Erik Lange")], about: "Lifts, hallways, shared heating." }), EVENING)).toBe("Erik Lange. Lifts, hallways, shared heating.");
    expect(teamLine(words({ people: [person("david", "David Thaler")], partnerName: "Isar Homes" }), EVENING)).toBe("David Thaler. Works for Isar Homes.");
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

  it("sends building-wide work to the team that takes it, everything else as before", () => {
    const t = (id: string, kind: string, city: string | null, manager: string, buildingWide = false) => ({ id, kind, city, manager: { id: manager }, buildingWide });
    const teams = [t("maint", "maintenance", "Berlin", "m_arbio"), t("building", "maintenance", "Berlin", "m_arbio", true), t("isar", "maintenance", "Munich", "m_isar"), t("comms", "guest_comms", null, "m_arbio")];
    expect(teamFor(teams, "maintenance", "Berlin", "m_arbio", "building")?.id).toBe("building");
    expect(teamFor(teams, "maintenance", "Berlin", "m_arbio", "unit")?.id).toBe("maint");
    expect(teamFor(teams, "maintenance", "Berlin", "m_arbio")?.id).toBe("maint");
    // A manager without a building team: their own maintenance team takes the building too.
    expect(teamFor(teams, "maintenance", "Munich", "m_isar", "building")?.id).toBe("isar");
    expect(teamFor(teams, "guest_comms", "Munich", "m_isar")?.id).toBe("comms");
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
  beforeAll(async () => {
    orm = await createTestOrm();
    await seedBase(orm);
    const s = services(orm);
    const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
    await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle });
    await settle();
    now = new Date();
  });
  afterAll(async () => {
    await orm?.close();
  });
  const teamsOf = (manager?: string) => new TeamsService(orm.em, new CaseViewService(orm.em, noDocuments)).list({ manager }, now);
  const apartmentsOf = () => new ApartmentsService(orm.em, new JobViewService(orm.em, services(orm).conversations), new CaseViewService(orm.em, noDocuments));

  it("GET /teams: people, a sentence and one word per team", async () => {
    const teams = await teamsOf();
    const by = (name: string) => teams.find((t) => t.name === name)!;
    expect(by("Guest Communication")).toMatchObject({ word: "1 guest waiting", tone: "alert", onDutyId: "lena", line: expect.stringMatching(/^Lena Meyer is on (tonight|today)\.$/) });
    // Anna waits once: her "asked for a person" ticket is the chat, not work to pick up; and a case
    // counts once per team, so her Wi-Fi check does not count again.
    expect(by("Guest Communication").work).toEqual({ guestsWaiting: 1, toPickUp: 0, inProgress: 0, blocked: 0, late: 0 });
    expect(by("Building services")).toMatchObject({ line: "Erik Lange. Lifts, hallways, shared heating.", word: "1 blocked", tone: "alert", buildingWide: true });
    expect(by("Maintenance Berlin")).toMatchObject({ line: "Jonas Becker leads. Hannes Haas, Tom Weber.", word: "1 to pick up", tone: "strong", leadId: "jonas" });
    // Marta has the reclean at BER-KRZ-102 and the turnover cleaning at BER-KRZ-101 (the apartment design's sample).
    expect(by("Cleaning Berlin")).toMatchObject({ line: "Marta Kowalski.", word: "2 in progress", tone: "quiet" });
    // The guest is in; the keypad itself still needs a look (the locked-out case's repair).
    expect(by("Isar Homes Maintenance")).toMatchObject({ line: "Katrin Huber leads. David Thaler. Works for Isar Homes GmbH.", word: "1 to pick up", tone: "strong" });
    // A team without people is said by what it looks after.
    expect(by("Local team Vienna")).toMatchObject({ line: "Check-ins, keys, checks before arrival.", word: "Nothing open" });
    // Local team Berlin has its people: who is on, who leads, what it does.
    // "tonight" from 18:00 to 06:00 in Berlin, else "today" (the team line's rule): the test reads the same clock.
    const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Europe/Berlin" }).format(new Date()));
    expect(by("Local team Berlin").line).toBe(`Aylin Demir is on ${hour >= 18 || hour < 6 ? "tonight" : "today"}. Sven Hoffmann leads. Check-ins, keys, checks before arrival.`);
    // each row's cases are the ones its board (teamId) lists; never a number over an empty board.
    const cb = new CaseViewService(orm.em, noDocuments);
    for (const t of teams) {
      const b = await cb.board({ scope: "all", teamId: t.id }, { staffId: "lena", name: "Lena Meyer" }, now);
      const openCases = b.needsYou.length + (b.waitingForOthers?.length ?? 0) + b.onTrack.length;
      const counted = t.work.guestsWaiting + t.work.blocked + t.work.toPickUp + t.work.inProgress;
      expect(b.team, t.name).toEqual({ id: t.id, name: t.name });
      expect(counted, t.name).toBeLessThanOrEqual(openCases);
      if (t.word !== "Nothing open") expect(openCases, t.name).toBeGreaterThan(0);
      else expect(openCases, t.name).toBe(0);
    }
    expect(by("Isar Homes Cleaning").line).toBe("Cleaning between stays, and again when a guest finds it not clean. Works for Isar Homes GmbH.");
    expect(teams.filter((t) => t.line === "Nobody is on this team yet.")).toEqual([]);
    expect(by("Maintenance Berlin").people!.map((p) => p.name)).toEqual(["Jonas Becker", "Hannes Haas", "Tom Weber"]);
  });

  it("a partner sees its own teams and the platform's that work for it, with its own work only", async () => {
    const teams = await teamsOf("m_isar");
    expect(teams.map((t) => t.name).sort()).toEqual(["Guest Communication", "Isar Homes Cleaning", "Isar Homes Local team", "Isar Homes Maintenance"]);
    // Anna (Vienna, Arbio's) is not Isar Homes' guest.
    expect(teams.find((t) => t.name === "Guest Communication")!.work).toEqual({ guestsWaiting: 0, toPickUp: 0, inProgress: 0, blocked: 0, late: 0 });
    expect(teams.find((t) => t.name === "Isar Homes Maintenance")!.word).toBe("1 to pick up");
  });

  it("keeps a closed case with open work on the board: the same work the team counts", async () => {
    const cb = new CaseViewService(orm.em, noDocuments);
    const katrin = { staffId: "katrin", name: "Katrin Huber" };
    const board = await cb.board({ scope: "all", manager: "m_isar" }, katrin, now);
    expect(board.closedToday).toEqual([]);
    // The lock is due in two days: not "now" (U1-12). It stays on the board, not waiting for her.
    expect(board.needsYou).toHaveLength(0);
    const keypad = board.onTrack.find((c) => c.place === "MUC-SCH-102")!;
    expect(keypad).toMatchObject({ place: "MUC-SCH-102", stage: "confirmed", needsYou: null, word: "Follow-up work" });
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
    const anonymous = await cb.board({ scope: "all", manager: "m_isar" }, { staffId: null, name: null }, now);
    expect(anonymous.onTrack.map((c) => c.caseId)).toEqual([keypad.caseId]);
    expect(await cb.detail(keypad.caseId, { staffId: null, name: null }, {}, now)).toMatchObject({ status: "Follow-up work", statusTone: "plain", fix: { callouts: [] } });
  });

  it("GET /apartments: the lift on every apartment of its building, with the case's title and attention", async () => {
    const cb = new CaseViewService(orm.em, noDocuments);
    const apartments = apartmentsOf();
    const list = await apartments.list({}, now);
    const lin = list.filter((a) => a.buildingName === "Linienstraße 112");
    expect(lin.length).toBeGreaterThan(1);
    for (const a of lin.filter((x) => x.code !== "BER-MIT-305")) {
      expect(a.openCase).toMatchObject({ title: "Lift out of order", stage: "assigned", attention: "blocked", wholeBuilding: true, line: "The owner has to approve €640 first." });
    }
    // An apartment with a case of its own shows that one.
    expect(list.find((a) => a.code === "BER-MIT-305")!.openCase).toMatchObject({ title: "Dishwasher leaks", stage: "reported", attention: null, wholeBuilding: false });
    // Anna is waiting for a person; the bathroom is on its way.
    expect(list.find((a) => a.code === "VIE-NEU-101")!.openCase).toMatchObject({ title: "Wi-Fi not working", attention: "waiting" });
    expect(list.find((a) => a.code === "BER-KRZ-102")!.openCase).toMatchObject({ attention: null, line: expect.stringMatching(/^Marta arrives (at|tomorrow at) \d{1,2}:\d\d\./) });
    // Elsewhere nothing.
    expect(list.find((a) => a.code === "VIE-NEU-102")!.openCase).toBeNull();

    // The detail's sentence comes from the case's card, the same as the board's at the same time.
    const d = await apartments.detail("BER-KRZ-102", {}, now);
    const board = await cb.board({ scope: "all" }, { staffId: null, name: null }, now);
    expect(d.openCase!.line).toBe([...board.needsYou, ...board.onTrack].find((c) => c.caseId === d.openCase!.id)!.line);
  });

  it("filters apartments by manager in the api", async () => {
    const apartments = apartmentsOf();
    const isar = await apartments.list({ manager: "m_isar" }, now);
    expect(isar.length).toBeGreaterThan(0);
    expect(isar.every((a) => a.manager.id === "m_isar")).toBe(true);
    await expect(apartments.detail("MUC-SCH-102", { manager: "m_isar" }, now)).resolves.toMatchObject({ code: "MUC-SCH-102" });
    await expect(apartments.detail("BER-MIT-101", { manager: "m_isar" }, now)).rejects.toThrow(/No apartment/);
  });

  it("shows a guest's building-wide problem on the building's other apartments, and routes it to the building team", async () => {
    const s = services(orm);
    // The guest at BER-KRZ-203 (James at -101 already has a case open: the apartment design's sample).
    const r = await orm.em.fork().findOneOrFail(ReservationSchema, { unit: { code: "BER-KRZ-203" }, status: "in_house" });
    const conv = await s.conversations.findOrStart({ reservationId: r.id, channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "The lift is stuck on the ground floor.", audience: "everyone" }, { type: "guest" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "lift_out_of_order", summary: "Lift stuck" }, { type: "agent", agentId: "concierge" });
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, { type: "agent", agentId: "concierge" });
    const list = await apartmentsOf().list({}, now);
    // Building-wide work: said once on the building's heading, so every apartment of it carries the flag,
    // the reporting guest's own apartment too.
    expect(list.find((a) => a.code === "BER-KRZ-204")!.openCase).toMatchObject({ id: c.id, title: "Lift out of order", wholeBuilding: true });
    expect(list.find((a) => a.code === "BER-KRZ-203")!.openCase).toMatchObject({ id: c.id, wholeBuilding: true });
    // The playbook's lift ticket is building work from the start: Building services has it.
    const teams = await teamsOf();
    expect(teams.find((t) => t.name === "Building services")!.work!.toPickUp).toBe(1);
  });

  it("keeps a widened ticket with the team it had", async () => {
    const s = services(orm);
    const em = orm.em.fork();
    const before = await teamsOf();
    const dish = (await s.tickets.list({ status: "open" })).find((t) => t.title.startsWith("Dishwasher leaks"))!;
    await s.tickets.assign(dish.id, { assignee: "Tom Weber" }, { type: "staff", staffId: "jonas", name: "Jonas Becker" });
    const units = (await em.find(UnitSchema, { building: { name: "Linienstraße 112" } })).map((u) => u.id);
    const building = (await em.findOneOrFail(UnitSchema, units[0]!, { populate: ["building"] })).building.id;
    await s.tickets.changeScope(dish.id, { scope: { kind: "building", buildingId: building, unitIds: units }, reason: "Water reached the flat below" }, { type: "staff", staffId: "jonas", name: "Jonas Becker" });
    const after = await teamsOf();
    const work = (ts: typeof before, name: string) => ts.find((t) => t.name === name)!.work!;
    expect(work(after, "Maintenance Berlin")).toMatchObject({ toPickUp: work(before, "Maintenance Berlin").toPickUp - 1, inProgress: work(before, "Maintenance Berlin").inProgress + 1 });
    expect(work(after, "Building services")).toEqual(work(before, "Building services"));
  });
});
