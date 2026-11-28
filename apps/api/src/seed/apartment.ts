/**
 * The apartment page's sample on BER-KRZ-101, made through the domain services
 * so every job has a real timeline: James's lukewarm shower (the case, Tom's visit today at 16:00 and
 * the check before Anna arrives), the turnover cleaning on his check-out day, and the owner's three
 * decisions on this apartment (the washing machine approved, the sofa bed declined, the worktop approved
 * and fitted on the blocked days). The owner's decisions happened weeks ago: they are made on a clock set
 * to those days (`onDay`), so every service writes that day itself: the events, the decision, the papers
 * (the cost approval's ref and its date line), the playbook trace.
 */
import type { Actor } from "@stayfix/contracts";
import { getPlaybook } from "@stayfix/playbook";
import { ReservationSchema, UnitSchema } from "../entities/index.js";
import { CAST } from "./cast.js";
import type { DemoDeps } from "./demo.js";

const CODE = "BER-KRZ-101";
const TZ = "Europe/Berlin";
const OWNER: Actor = { type: "owner", ownerId: "o_kaiser", name: "Kaiser Immobilien GmbH" };

export async function seedApartmentSample({ orm, conversations, cases, tickets, workflow, owners, settle }: DemoDeps) {
  const concierge: Actor = { type: "agent", agentId: "concierge" };
  const dispatcher: Actor = { type: "agent", agentId: "dispatcher" };
  const { jonas, tom, marta, hannes } = CAST;
  const em = orm.em.fork();
  const u = await em.findOneOrFail(UnitSchema, { code: CODE });
  const stays = await em.find(ReservationSchema, { unit: u.id, status: { $nin: ["cancelled", "checked_out"] } }, { orderBy: { checkIn: "asc" } });
  const james = stays.find((r) => r.status === "in_house");
  const anna = stays.find((r) => r.status === "upcoming");
  if (!james || !anna) throw new Error(`${CODE} needs a guest in house and a next guest for the design's sample`);
  const unit = { kind: "unit" as const, unitId: u.id };

  // 1. C-148: the shower is only lukewarm. The boiler's pressure is low and the reset did not help;
  // Tom took the job and comes today at 16:00 (tomorrow when the demo starts after 15:00).
  {
    const conv = await conversations.findOrStart({ reservationId: james.id, channel: "app_chat" });
    const guest = (text: string) => conversations.post(conv.id, { role: "guest", text, audience: "everyone" }, { type: "guest" });
    const fixie = (text: string) => conversations.post(conv.id, { role: "agent", text, audience: "everyone" }, concierge);
    await guest("The shower water is only lukewarm since this morning.");
    const c = await cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "Shower water only lukewarm" }, concierge);
    await fixie("Sorry, James. The boiler is in the cupboard left of the kitchen sink. What does the needle on its pressure gauge show? It should be between 1 and 2 bar.");
    await guest("It shows 0.8. I pressed the reset button, still lukewarm.");
    const { tickets: opened, guestMessage } = await workflow.escalate(
      { caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false, note: "Boiler pressure 0.8 bar, the reset did not help." },
      concierge,
    );
    await fixie(guestMessage!);
    const fix = opened.find((t) => t.playbookStep === "fix_boiler")!;
    await tickets.assign(fix.id, { assignee: tom.name }, tom);
    await tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    const visitDay = localNow().hour < 15 ? 0 : 1;
    await tickets.setEta(fix.id, { eta: localAt(visitDay, 16).toISOString() }, tom);
    await settle();

    // The check before the next arrival, opened as the playbook's follow-up.
    const pre = getPlaybook("no_hot_water")!.tickets.find((t) => t.id === "precheck_next_arrival")!;
    const check = await tickets.create(
      { caseId: c.id, title: pre.title.replace("{unit.code}", CODE), description: pre.description, team: pre.team, scope: unit, priority: pre.priority, slaMinutes: pre.slaMinutes ?? null, playbookStep: pre.id, guestFacing: false },
      dispatcher,
    );
    // Jonas gives it the evening before Anna arrives (a person's time: the follow-up rule keeps it).
    await tickets.setDue(check.id, { dueAt: dayOf(anna.checkIn, -1, 18), reason: "The evening before Anna arrives." }, jonas);
  }

  // 2. The turnover cleaning on James's check-out day, Marta's.
  {
    const clean = await tickets.create(
      { caseId: null, title: "Turnover cleaning", description: `After ${james.guest.name.split(" ")[0]} leaves, before Anna arrives.`, team: "cleaning", scope: unit, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false },
      jonas,
      undefined,
      { dueAt: dayOf(james.checkOut, 0, 15) },
    );
    await tickets.assign(clean.id, { assignee: marta.name }, marta);
  }

  // 3. The owner's decisions here (dates as in the design, relative to the seed's day: 27 Nov). Asked in
  // the morning, decided in the afternoon of that day; the worktop's fitting time is given today.
  async function repair(r: { title: string; amountEur: number; note: string; decidedDaysAgo: number; approved: boolean; ownerNote?: string; then: "done" | "cancel" | "fit" }) {
    const who = r.then === "fit" ? hannes : tom;
    const { kase, t } = await onDay(localAt(-r.decidedDaysAgo, 10), async () => {
      const kase = await cases.openTeam({ playbookId: "other", summary: r.title, unitId: u.id, wholeBuilding: false }, jonas);
      const t = await tickets.create({ caseId: kase.id, title: r.title, description: r.note, team: "maintenance", scope: unit, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, jonas);
      await tickets.assign(t.id, { assignee: who.name }, who);
      await tickets.changeStatus(t.id, { to: "acknowledged" }, who);
      await owners.estimate(t.id, { amountEur: r.amountEur, note: r.note }, who);
      await settle();
      return { kase, t };
    });
    await onDay(localAt(-r.decidedDaysAgo, 14), async () => {
      await owners.decide(t.id, "o_kaiser", { approved: r.approved, note: r.ownerNote }, OWNER);
      if (r.then === "done") {
        await tickets.changeStatus(t.id, { to: "in_progress" }, who);
        await tickets.changeStatus(t.id, { to: "done", reason: "Fitted and tested" }, who);
      } else if (r.then === "cancel") {
        await tickets.changeStatus(t.id, { to: "cancelled", reason: "The owner declined: wait for the spring." }, jonas);
      }
      await settle();
      // Declined: nothing was done, the case is closed; done: it resolves itself (or here).
      if (r.then === "cancel") await cases.setStatus(kase.id, "closed", jonas);
      else await workflow.closeTeamCaseIfDone(kase.id, jonas);
      await settle();
    });
    // The worktop is fitted on the blocked days (7 Dec).
    if (r.then === "fit") await tickets.setEta(t.id, { eta: localAt(10, 9).toISOString() }, who);
  }

  await repair({ title: "Replace the washing machine", amountEur: 1180, note: "The drum bearing is gone: a new Bosch Serie 6, with fitting and taking the old one away.", decidedDaysAgo: 55, approved: true, then: "done" });
  await repair({ title: "New sofa bed", amountEur: 920, note: "The sofa bed's frame is bent; guests sleep badly on it.", decidedDaysAgo: 37, approved: false, ownerNote: "Wait for the spring.", then: "cancel" });
  await repair({ title: "New kitchen worktop", amountEur: 1450, note: "The worktop is swollen at the sink: a new one, fitted on 7 and 8 Dec.", decidedDaysAgo: 15, approved: true, then: "fit" });
  await settle();
}

/**
 * Runs `work` on a clock set to `when` (and running on from there), then puts the real clock back: every
 * `new Date()` and `Date.now()` in the services, the ORM and the reactions it settles reads that day.
 * Only for the seed: while it runs (a second or so, also in a demo reset) the whole process reads that
 * day, the sweepers too; nothing it writes is due in the window.
 */
export async function onDay<T>(when: Date, work: () => Promise<T>): Promise<T> {
  const Real = Date;
  const offset = when.getTime() - Real.now();
  class Shifted extends Real {
    constructor(...args: unknown[]) {
      super(...((args.length ? args : [Real.now() + offset]) as [number]));
    }
    static override now() {
      return Real.now() + offset;
    }
    // A date made before the window is still a date (`v instanceof Date` in the ORM and the pg driver).
    static override [Symbol.hasInstance](v: unknown) {
      return v instanceof Real;
    }
  }
  globalThis.Date = Shifted as unknown as DateConstructor;
  try {
    return await work();
  } finally {
    globalThis.Date = Real;
  }
}

/** Now on the wall clock in Berlin. */
function localNow() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hourCycle: "h23", hour: "2-digit" }).formatToParts(new Date()).map((p) => [p.type, p.value]));
  return { hour: Number(parts.hour) };
}

/** A day from today (in Berlin) at this hour, Berlin time. */
function localAt(daysFromToday: number, hour: number): Date {
  return dayOf(new Date(), daysFromToday, hour);
}

/** The Berlin day of `at`, plus some days, at this hour, Berlin time. */
function dayOf(at: Date, plusDays: number, hour: number): Date {
  const base = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(at);
  const day = new Date(Date.parse(`${base}T00:00:00Z`) + plusDays * 86_400_000).toISOString().slice(0, 10);
  const guess = new Date(`${day}T${String(hour).padStart(2, "0")}:00:00Z`);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(guess).map((x) => [x.type, x.value]));
  const wall = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!);
  return new Date(guess.getTime() - (wall - guess.getTime()));
}
