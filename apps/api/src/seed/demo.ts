/**
 * The demo's open work at the snapshot, made through the domain services on the pack's own stays and
 * conversations so every job has a real timeline. Three situations of the pack (`data/situations.json`):
 *  - S01: Anna's gas boiler in Lindenhof Loft 31 shows F.28 again; Lena answers her, nobody has the repair yet;
 *  - S02: the smart lock of Lindenhof Studio 11 is nearly flat before Daniel's late self check-in tonight;
 *  - S05: the automatic reply told Carlos the Kanalblick Loft has a washing machine; it is out of order.
 * What can still happen after the snapshot is not played here.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import type { CaseWorkflowService } from "../domain/case-workflow.service.js";
import type { CasesService } from "../domain/cases.service.js";
import type { ConversationsService } from "../domain/conversations.service.js";
import type { OwnersService } from "../domain/owners.service.js";
import type { TicketsService } from "../domain/tickets.service.js";
import { ConversationSchema, ReservationSchema, SmartLockSchema, StaffLocationSchema, UnitSchema } from "../entities/index.js";
import { CAST } from "./cast.js";
import { seedLearning } from "./learning.js";
import { readPack } from "./pack.js";
import { seedSuggestions } from "./suggestions.js";

export interface DemoDeps {
  orm: MikroORM;
  conversations: ConversationsService;
  cases: CasesService;
  tickets: TicketsService;
  workflow: CaseWorkflowService;
  owners: OwnersService;
  /** Wait until reactions triggered so far have run. */
  settle: () => Promise<void>;
  /** The video's start: Anna's S01 is left unreported (`seedStory` shapes her stay). */
  story?: boolean;
}

/** The situations' stays. */
export const DEMO = {
  anna: { reservationId: "rsv-3eeb36b503f1", unitId: "unt-a80ad179fd0b" },
  daniel: { reservationId: "rsv-198d6c3f0eda", unitId: "unt-04d1cfc2733a", lockId: "sml-a8eb8ee4c426" },
  carlos: { reservationId: "rsv-7d4f21c4d58c", unitId: "unt-01c572fed84c" },
} as const;

export async function seedDemo({ orm, conversations, cases, tickets, workflow, settle, story = false }: DemoDeps) {
  const concierge: Actor = { type: "agent", agentId: "concierge" };
  const { lena, sophie } = CAST;
  const conversationOf = async (reservationId: string) => (await orm.em.fork().findOneOrFail(ConversationSchema, { reservation: reservationId }, { orderBy: { createdAt: "desc" } })).id;

  // S01. The reset helped for a while, then F.28 came back; Lena wrote at 09:04 and answers Anna now.
  if (!story) {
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

  // Where the people who share their location are now: invented positions, only the latest is kept.
  {
    const em = orm.em.fork();
    const now = new Date();
    for (const [personId, p] of Object.entries(readPack().overlay.positions)) em.create(StaffLocationSchema, { person: personId, lat: p.lat, lng: p.lng, accuracy: 20, at: new Date(now.getTime() - 2 * 60_000) });
    await em.flush();
  }

  await seedLearning(orm); // closed cases the playbooks learn from
  await seedSuggestions(orm); // the Suggestions page's demo
  await settle();
}
