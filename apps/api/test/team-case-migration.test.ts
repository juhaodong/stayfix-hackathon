/** The migration turns tickets that have no case into team cases. */
import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestOrm, resetDb } from "./db.js";

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});

it("backfills loose tickets into team cases with a conversation of their own", async () => {
  await resetDb(orm);
  await orm.migrator.down({ to: "Migration20261125212212" });
  const sql = (q: string) => orm.em.getConnection().execute(q);
  const ticket = (id: string, key: string, scope: object, status: string) =>
    sql(`insert into ticket (id, key, case_id, title, description, team, scope, status, priority, guest_facing, created_by, created_at, updated_at)
         values ('${id}', '${key}', null, 'Loose ${id}', '', 'maintenance', '${JSON.stringify(scope)}', '${status}', 'p2', false, '{"type":"system"}', now(), now())`);
  await ticket("tkt_lift", "SF-1", { kind: "building", buildingId: "b1", unitIds: ["u2", "u1"] }, "blocked");
  await ticket("tkt_dish", "SF-2", { kind: "unit", unitId: "u1" }, "done");

  await orm.migrator.up();
  const rows = await sql(
    `select t.id, c.origin, c.whole_building, c.unit_id, c.status, c.reservation_id, c.summary, v.reservation_id as conv_reservation
       from ticket t join guest_case c on c.id = t.case_id join conversation v on v.id = c.conversation_id order by t.id`,
  );
  expect(rows).toEqual([
    { id: "tkt_dish", origin: "team", whole_building: false, unit_id: "u1", status: "closed", reservation_id: null, summary: "Loose tkt_dish", conv_reservation: null },
    { id: "tkt_lift", origin: "team", whole_building: true, unit_id: "u2", status: "in_progress", reservation_id: null, summary: "Loose tkt_lift", conv_reservation: null },
  ]);
  expect(await sql(`select count(*)::int as n from ticket where case_id is null`)).toEqual([{ n: 0 }]);
});
