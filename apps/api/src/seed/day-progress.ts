/**
 * After the frozen situations are imported, the day goes on through the services (real events, now):
 * colleagues take some, a technician is booked, one waits for a part, one for the owner's OK, some are
 * closed, Fixie closes one on its own; a handful still need someone. Only the situations imported by
 * this call move, so importing twice moves nothing twice.
 */
import type { Actor } from "@stayfix/contracts";
import { CaseSchema } from "../entities/index.js";
import { CAST } from "./cast.js";
import type { DemoDeps } from "./demo.js";
import { readReplays } from "./replays.js";

type Job = { id: string; team: string };
type Situation = { caseId: string; conversationId: string; jobs: Job[] };
type Deps = Omit<DemoDeps, "settle">;

const concierge: Actor = { type: "agent", agentId: "concierge" };
const SCHAEDLINGSFREI = { type: "staff", staffId: "b3fe432284c07932b6246f6e", name: "Schädlingsfrei Wien" } as const;
const HOUR = 3_600_000;

const team = (s: Situation, name: string) => s.jobs.filter((j) => j.team === name);

const PLAN: Record<string, (d: Deps, s: Situation, now: Date) => Promise<void>> = {
  // Mould in Garden Flat 02: Lena answers the family herself and works on it.
  S03: async (d, s) => {
    await d.workflow.answerGuest(s.conversationId, { mode: "assisted", assigneeId: CAST.lena.staffId }, CAST.lena);
    const [first] = team(s, "guest_communication");
    if (first) {
      await d.tickets.take(first.id, { assignee: CAST.lena.name }, CAST.lena);
      await d.tickets.changeStatus(first.id, { to: "in_progress" }, CAST.lena);
    }
  },
  // Cold shower in Balcony 21: Kowalczyk is booked within the next two hours; Lena told Sarah.
  S04: async (d, s, now) => {
    for (const j of team(s, "property_management")) await d.tickets.take(j.id, { assignee: CAST.kowalczyk.name, eta: new Date(now.getTime() + 1.5 * HOUR).toISOString() }, CAST.jonas);
    for (const j of team(s, "guest_communication")) await d.tickets.changeStatus(j.id, { to: "done", reason: "Told Sarah the technician comes this afternoon." }, CAST.lena);
  },
  // Carlos asked about the washing machine: Fixie answered and closes it on its own.
  S05: async (d, s) => {
    for (const j of team(s, "guest_communication")) await d.tickets.changeStatus(j.id, { to: "cancelled", reason: "Fixie answered: washing machine and dryer are in the bathroom." }, concierge);
    await d.workflow.resolve({ caseId: s.caseId, guestConfirmed: true }, concierge);
  },
  // Smoke detector in Hofgarten Top 7: Wagner is on site and waits for the right battery.
  S06: async (d, s, now) => {
    for (const j of team(s, "property_management")) {
      await d.tickets.take(j.id, { assignee: CAST.wagner.name }, CAST.katharina);
      await d.tickets.changeStatus(j.id, { to: "in_progress" }, CAST.wagner);
      const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna" }).format(new Date(now.getTime() + 24 * HOUR));
      await d.tickets.changeStatus(j.id, { to: "blocked", hold: { kind: "part", part: "Smoke detector battery (10-year)", orderedBy: "Installateur Wagner", arrives: tomorrow } }, CAST.wagner);
    }
    for (const j of team(s, "guest_communication")) await d.tickets.changeStatus(j.id, { to: "done", reason: "Told the family a technician is on the way." }, CAST.katharina);
  },
  // Henrik's Wi-Fi: Tomás walked him through the FRITZ!Box; it works again, closed.
  S09: async (d, s) => {
    await d.workflow.answerGuest(s.conversationId, { mode: "assisted", assigneeId: CAST.tomas.staffId }, CAST.tomas);
    for (const j of team(s, "guest_communication")) {
      await d.tickets.take(j.id, { assignee: CAST.tomas.name }, CAST.tomas);
      await d.tickets.changeStatus(j.id, { to: "done", reason: "Router restarted with the right network; Henrik is online." }, CAST.tomas);
    }
    await d.workflow.resolve({ caseId: s.caseId, guestConfirmed: true }, CAST.tomas);
  },
  // Bed bugs in the Stadtbahn Studio: Priya looks after Chloé; the treatment waits for the owner's OK.
  S11: async (d, s) => {
    await d.workflow.answerGuest(s.conversationId, { mode: "assisted", assigneeId: CAST.priya.staffId }, CAST.priya);
    const [first] = team(s, "guest_communication");
    if (first) {
      await d.tickets.take(first.id, { assignee: CAST.priya.name }, CAST.priya);
      await d.tickets.changeStatus(first.id, { to: "in_progress" }, CAST.priya);
    }
    const c = await d.orm.em.fork().findOneOrFail(CaseSchema, s.caseId, { fields: ["reservation", "unit"] });
    const treatment = await d.tickets.create(
      {
        caseId: s.caseId,
        title: "Bed bug treatment",
        description: "Heat treatment of the studio and the mattress.",
        team: "property_management",
        scope: c.reservation ? { kind: "reservation", reservationId: c.reservation.id, unitId: c.unit.id } : { kind: "unit", unitId: c.unit.id },
        priority: "p2",
        slaMinutes: null,
        playbookStep: null,
        guestFacing: false,
      },
      CAST.katharina,
    );
    await d.tickets.take(treatment.id, { assignee: SCHAEDLINGSFREI.name }, CAST.katharina);
    await d.owners.holdWithCost(treatment.id, { reason: "Heat treatment, two visits.", costEur: 1200 }, SCHAEDLINGSFREI);
  },
  // Laura asked in Italian for a travel cot and parking: Tomás answered, closed.
  S14: async (d, s) => {
    for (const j of team(s, "guest_communication")) {
      await d.tickets.take(j.id, { assignee: CAST.tomas.name }, CAST.tomas);
      await d.tickets.changeStatus(j.id, { to: "done", reason: "Travel cot set up; parking at Garage Westbahnhof." }, CAST.tomas);
    }
    await d.workflow.resolve({ caseId: s.caseId, guestConfirmed: true }, CAST.tomas);
  },
};

/** The imported situations' case, conversation and jobs, by their recorded ids. */
function situations(): Map<string, Situation> {
  const out = new Map<string, Situation>();
  for (const f of readReplays()) {
    if (!("replay" in f)) continue;
    const { rows, situation } = f.replay;
    const kase = rows.guest_case[0];
    if (!kase || typeof kase.id !== "string") continue;
    out.set(situation, {
      caseId: kase.id,
      conversationId: String(kase.conversation_id),
      jobs: rows.ticket.flatMap((t) => (typeof t.id === "string" && t.case_id === kase.id ? [{ id: t.id, team: String(t.team) }] : [])),
    });
  }
  return out;
}

export async function progressDay(deps: DemoDeps, imported: readonly string[], now = new Date()): Promise<string[]> {
  const known = situations();
  const moved: string[] = [];
  for (const name of imported) {
    const plan = PLAN[name];
    const s = known.get(name);
    if (!plan || !s) continue;
    try {
      await plan(deps, s, now);
      await deps.settle();
      moved.push(name);
    } catch (err) {
      console.warn(`day progress ${name}: ${(err as Error).message}, left as imported`);
    }
  }
  return moved;
}
