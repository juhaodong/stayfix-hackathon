/**
 * The demo work the tests were written against: three of the pack's situations opened through the
 * services after the demo seed (S01 Anna's boiler, S02 Daniel's lock battery, S05 Carlos's washing machine),
 * without the frozen situations.
 */
import type { Actor } from "@stayfix/contracts";
import { ReservationSchema, SmartLockSchema, UnitSchema } from "../src/entities/index.js";
import { CAST } from "../src/seed/cast.js";
import { DEMO, seedDemo, type DemoDeps } from "../src/seed/demo.js";

export async function seedDemoWithCases(deps: DemoDeps) {
  await seedDemo({ ...deps, replays: new URL("file:///nonexistent-stayfix-replays/") });
  const { orm, conversations, cases, tickets, workflow, settle } = deps;
  const concierge: Actor = { type: "agent", agentId: "concierge" };
  const { lena, sophie } = CAST;
  const conversationOf = async (reservationId: string) => (await conversations.findOrStart({ reservationId, channel: "app_chat" })).id;

  // S01. The reset helped for a while, then F.28 came back; Lena wrote at 09:04 and answers Anna now.
  {
    const conversationId = await conversationOf(DEMO.anna.reservationId);
    const c = await cases.open({ conversationId, playbookId: "no_heating", summary: "Gas boiler shows F.28 again: no heating, no hot water, 15 degrees", severity: "high" }, concierge);
    await workflow.escalate(
      { caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false, note: "The reset worked for a while, then F.28 came back. A two year old in the flat; one electric heater is not enough for the bedroom under the roof." },
      concierge,
    );
    await settle();
    await workflow.answerGuest(conversationId, { mode: "assisted", assigneeId: lena.staffId }, lena);
  }

  // S02. Daniel checks in by himself around 23:30 with one code for every door; the apartment lock is at 9 %.
  {
    const em = orm.em.fork();
    const lock = await em.findOneOrFail(SmartLockSchema, DEMO.daniel.lockId);
    const daniel = await em.findOneOrFail(ReservationSchema, DEMO.daniel.reservationId);
    const unit = await em.findOneOrFail(UnitSchema, DEMO.daniel.unitId);
    const kase = await cases.openTeam({ playbookId: "other", summary: `Smart lock at ${lock.batteryLevel ?? 0} % before a late self check-in`, unitId: unit.id, wholeBuilding: false }, sophie);
    const minutes = Math.max(60, Math.ceil((daniel.checkInAt.getTime() - 60 * 60_000 - Date.now()) / 60_000));
    const job = await tickets.create(
      {
        caseId: kase.id,
        title: `Change the smart lock batteries at ${unit.name}`,
        description: `The apartment lock (${lock.name}) is at ${lock.batteryLevel ?? 0} %. ${daniel.guest.firstName} arrives late tonight and lets himself in with his personal code. A flat lock blinks red and does not open.`,
        team: "property_management",
        scope: { kind: "reservation", reservationId: daniel.id, unitId: unit.id },
        priority: "p2",
        slaMinutes: minutes,
        playbookStep: null,
        guestFacing: false,
      },
      sophie,
    );
    await tickets.assign(job.id, { assigneeId: sophie.staffId }, sophie);
  }

  // S05. The automatic reply promised a washing machine; the pack's plan already has its repair waiting for a part.
  {
    const conversationId = await conversationOf(DEMO.carlos.reservationId);
    const unit = await orm.em.fork().findOneOrFail(UnitSchema, DEMO.carlos.unitId);
    const c = await cases.open({ conversationId, playbookId: "other", summary: "Told there is a washing machine, but it is out of order", severity: "medium" }, concierge);
    await tickets.create(
      {
        caseId: c.id,
        title: "Correct the washing machine answer for Carlos",
        description: "At 08:56 the automatic reply said the Kanalblick Loft has a washing machine and a dryer. The washing machine is out of order (part ordered, no date). Tell him before he arrives, and where the nearest laundromat is.",
        team: "guest_communication",
        scope: { kind: "reservation", reservationId: DEMO.carlos.reservationId, unitId: unit.id },
        priority: "p2",
        slaMinutes: 120,
        playbookStep: null,
        guestFacing: false,
      },
      concierge,
    );
  }

  await settle();
}
