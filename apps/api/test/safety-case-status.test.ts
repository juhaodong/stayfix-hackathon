/** Pins the case status each command moves to, and that `CASE_TRANSITIONS` is the only way a case's status moves. */
import type { MikroORM } from "@mikro-orm/postgresql";
import { CASE_TRANSITIONS, CaseStatus, ORGANISATION_ID, type Actor, type DomainEvent } from "@stayfix/contracts";
import { CaseSchema } from "../src/entities/index.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DOMAIN_EVENT } from "../src/domain/event-bus.js";
import { GuestStatusReaction } from "../src/reactions/guest-status.reaction.js";
import { createTeam, createTestOrm, resetDb, services } from "./db.js";

const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const concierge: Actor = { type: "agent", agentId: "concierge" };
const HOUR = 3_600_000;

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
  await createTeam(em, { manager: ORGANISATION_ID, id: "t_gc", kind: "guest_communication", name: "Guest Communication", city: null, leadId: null, onDutyId: "lena", about: null, people: [{ id: "lena", name: "Lena Meyer" }] });
  await createTeam(em, { manager: ORGANISATION_ID, id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", leadId: null, onDutyId: null, about: null, people: [{ id: "tom", name: "Tom Weber" }] });
  await em.flush();
});

type World = Awaited<ReturnType<typeof world>>;

/** A guest's hot-water case with the guest status reaction wired as the api does. */
async function world() {
  const s = services(orm);
  const guestStatus = new GuestStatusReaction(s.workflow);
  const running: Promise<void>[] = [];
  s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => running.push(guestStatus.handle(e)));
  const quiet = async () => {
    for (let n = 0; n < running.length; ) {
      const batch = running.slice(n);
      n = running.length;
      await Promise.all(batch);
    }
  };
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water in the shower.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  const fix = async () => (await s.tickets.list({ caseId: c.id })).find((t) => t.guestFacing)!;
  return { s, conv, c, quiet, fix };
}

const escalated = (w: World) => w.s.workflow.escalate({ caseId: w.c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
const accept = async (w: World) => {
  const fix = await w.fix();
  await w.s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await w.s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
};
const accepted = async (w: World) => {
  await escalated(w);
  await accept(w);
};
const repairDone = async (w: World) => {
  await accepted(w);
  await w.quiet();
  await w.s.tickets.changeStatus((await w.fix()).id, { to: "done" }, tom);
};
const resolved = async (w: World) => {
  await escalated(w);
  await w.s.workflow.resolve({ caseId: w.c.id, guestConfirmed: false }, lena);
};

type Row = { command: string; from: CaseStatus; setup: (w: World) => Promise<unknown>; run: (w: World) => Promise<unknown>; moves: string[] };

const ROWS: Row[] = [
  { command: "escalate, self-help not tried yet", from: "triage", setup: async () => {}, run: (w) => w.s.workflow.escalate({ caseId: w.c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, concierge), moves: ["triage→self_serve"] },
  { command: "escalate, self-help failed", from: "triage", setup: async () => {}, run: escalated, moves: ["triage→escalated"] },
  {
    command: "escalate from self-help",
    from: "self_serve",
    setup: (w) => w.s.workflow.escalate({ caseId: w.c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, concierge),
    run: escalated,
    moves: ["self_serve→escalated"],
  },
  { command: "a technician is given the repair, not yet accepted", from: "escalated", setup: escalated, run: async (w) => w.s.tickets.assign((await w.fix()).id, { assignee: "Tom Weber" }, tom), moves: [] },
  { command: "a technician accepts the repair (guest status follows)", from: "escalated", setup: escalated, run: accept, moves: ["escalated→in_progress"] },
  { command: "workflow.resolve", from: "escalated", setup: escalated, run: (w) => w.s.workflow.resolve({ caseId: w.c.id, guestConfirmed: false }, lena), moves: ["escalated→resolved"] },
  { command: "workflow.resolve from triage", from: "triage", setup: async () => {}, run: (w) => w.s.workflow.resolve({ caseId: w.c.id, guestConfirmed: false }, lena), moves: ["triage→resolved"] },
  { command: "the guest's yes to “is it fixed?”", from: "in_progress", setup: repairDone, run: (w) => w.s.workflow.answerConfirm(w.c.id, "yes"), moves: ["in_progress→resolved"] },
  { command: "the guest's no to “is it fixed?”", from: "in_progress", setup: repairDone, run: (w) => w.s.workflow.answerConfirm(w.c.id, "no"), moves: ["in_progress→escalated"] },
  { command: "close without the guest's answer (two hours on)", from: "in_progress", setup: repairDone, run: (w) => w.s.workflow.closeWithoutAnswer(w.c.id, lena, new Date(Date.now() + 3 * HOUR)), moves: ["in_progress→resolved"] },
  { command: "move the guest", from: "escalated", setup: escalated, run: (w) => w.s.relocation.relocate(w.c.id, { unitId: "u2" }, lena), moves: ["escalated→resolved"] },
  { command: "POST /cases/:id/close to closed (setStatus)", from: "resolved", setup: resolved, run: (w) => w.s.cases.setStatus(w.c.id, "closed", lena), moves: ["resolved→closed"] },
  { command: "POST /cases/:id/reopen (setStatus in_progress) from resolved", from: "resolved", setup: resolved, run: (w) => w.s.cases.setStatus(w.c.id, "in_progress", lena), moves: ["resolved→in_progress"] },
  {
    command: "POST /cases/:id/reopen (setStatus in_progress) from closed",
    from: "closed",
    setup: async (w) => {
      await resolved(w);
      await w.s.cases.setStatus(w.c.id, "closed", lena);
    },
    run: (w) => w.s.cases.setStatus(w.c.id, "in_progress", lena),
    moves: ["closed→in_progress"],
  },
  { command: "setStatus to the status it has", from: "triage", setup: async () => {}, run: (w) => w.s.cases.setStatus(w.c.id, "triage", lena), moves: [] },
];

describe("case status moves by command", () => {
  it("opening a guest's case starts in triage; a team's case starts escalated; neither emits a move", async () => {
    const w = await world();
    expect(w.c.status).toBe("triage");
    const team = await w.s.cases.openTeam({ playbookId: "other", summary: "Leak", unitId: "u2", wholeBuilding: false }, lena);
    expect(team.status).toBe("escalated");
    expect(w.s.published.filter((e) => e.type === "case.status_changed")).toHaveLength(0);
  });

  it.each(ROWS)("$command: $from → $moves", async (row) => {
    const w = await world();
    await row.setup(w);
    await w.quiet();
    expect((await w.s.cases.get(w.c.id)).status).toBe(row.from);
    const mark = w.s.published.length;
    await row.run(w);
    await w.quiet();
    const moves = w.s.published.slice(mark).flatMap((e) => (e.type === "case.status_changed" && e.caseId === w.c.id ? [`${e.from}→${e.to}`] : []));
    expect(moves).toEqual(row.moves);
    expect((await w.s.cases.get(w.c.id)).status).toBe(row.moves.at(-1)?.split("→")[1] ?? row.from);
  });

  it("CasesService.setStatus makes exactly the moves CASE_TRANSITIONS allows; any other is refused with 409 and emits nothing", async () => {
    const w = await world();
    const all = CaseStatus.options;
    for (const from of all) {
      for (const to of all) {
        if (from === to) continue;
        await orm.em.fork().nativeUpdate(CaseSchema, w.c.id, { status: from });
        const mark = w.s.published.length;
        if (CASE_TRANSITIONS[from].includes(to)) {
          await w.s.cases.setStatus(w.c.id, to, lena);
          expect((await w.s.cases.get(w.c.id)).status, `${from}→${to}`).toBe(to);
        } else {
          await expect(w.s.cases.setStatus(w.c.id, to, lena), `${from}→${to}`).rejects.toMatchObject({ status: 409 });
          expect((await w.s.cases.get(w.c.id)).status).toBe(from);
          expect(w.s.published.slice(mark)).toHaveLength(0);
        }
      }
    }
  });
});
