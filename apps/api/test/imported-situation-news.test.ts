/** An imported situation's job (S04, no hot water at Balcony 21): the technician's steps reach its guest's group. */
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, expect, it } from "vitest";
import { clockTime } from "../src/domain/time.js";
import { TicketSchema } from "../src/entities/index.js";
import { guestGroupOf, loadGuestGroupFacts } from "../src/read/guest-group.js";
import { seedBase } from "../src/seed/base.js";
import { CAST } from "../src/seed/cast.js";
import { readPack } from "../src/seed/pack.js";
import { restoreReplays } from "../src/seed/replays.js";
import { createTestOrm, services } from "./db.js";

const JOB = "job-217109ac93f0";
let orm: MikroORM;

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const dir = mkdtempSync(join(tmpdir(), "replays-"));
  copyFileSync(fileURLToPath(new URL("../../../data/stayfix/replays/S04.json", import.meta.url)), join(dir, "S04.json"));
  expect((await restoreReplays(orm, { timezone: readPack().meta.timezone, dir: pathToFileURL(`${dir}/`) })).restored).toEqual(["S04"]);
});
afterAll(async () => {
  await orm?.close();
});

it("the partner technician takes it with a time, a colleague adds the job that holds it up and books it: every step is one of the guest's event lines", async () => {
  const s = services(orm);
  const kowalczyk: Actor = { type: "staff", staffId: CAST.kowalczyk.staffId, name: CAST.kowalczyk.name };
  const lena: Actor = { type: "staff", staffId: CAST.lena.staffId, name: CAST.lena.name };
  const job = await orm.em.fork().findOneOrFail(TicketSchema, JOB, { populate: ["case", "case.unit"] });
  const group = async () => guestGroupOf((await loadGuestGroupFacts(orm.em.fork(), job.case!.id))!, []).events;

  const eta = new Date(Date.now() + 35 * 60_000);
  await s.tickets.take(JOB, { assignee: CAST.kowalczyk.name, eta: eta.toISOString() }, kowalczyk);
  const at = clockTime(eta, "Europe/Berlin");
  expect((await group()).map((e) => [e.kind, e.who, e.time ?? null])).toEqual([
    ["accepted", null, null],
    ["arrives", null, at],
  ]);

  const sub = await s.tickets.create(
    { caseId: job.case!.id, title: "Reset the building's central boiler", description: "", team: "property_management", scope: { kind: "unit", unitId: job.case!.unit.id }, priority: "p2", slaMinutes: null, playbookStep: null, guestFacing: false, parentId: JOB, blocksParent: false },
    lena,
  );
  await s.tickets.changeStatus(JOB, { to: "blocked", hold: { kind: "job", ticketKey: sub.key } }, kowalczyk);
  const later = new Date(Date.now() + 180 * 60_000);
  await s.tickets.take(sub.id, { assignee: CAST.lena.name, eta: later.toISOString() }, lena);
  await s.tickets.changeStatus(sub.id, { to: "in_progress" }, lena);
  const events = await group();
  // A history, oldest first: the technician's steps, the hold, then the blocking job's own.
  expect(events.map((e) => [e.kind, e.who])).toEqual([
    ["accepted", null],
    ["arrives", null],
    ["on_hold", null],
    ["accepted", "Lena"],
    ["arrives", "Lena"],
    ["started", "Lena"],
  ]);
  expect(events.find((e) => e.kind === "arrives" && e.who === "Lena")?.time).toBe(clockTime(later, "Europe/Berlin"));
});
