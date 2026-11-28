import type { MikroORM } from "@mikro-orm/postgresql";
import { ORGANISATION_ID } from "@stayfix/contracts";
import { afterAll, beforeAll, expect, it } from "vitest";
import { PeopleService } from "../src/read/people.service.js";
import { createTeam, createTestOrm, resetDb } from "./db.js";

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
  await resetDb(orm);
  const em = orm.em.fork();
  await createTeam(em, {
    manager: ORGANISATION_ID,
    id: "t_pm",
    kind: "property_management",
    name: "Property Management Berlin",
    city: "Berlin",
    people: [
      { id: "sophie", name: "Sophie Wendt" },
      { id: "kowalczyk", name: "Haustechnik Kowalczyk", type: "Technician" },
    ],
  });
  await em.flush();
});
afterAll(async () => {
  await orm?.close();
});

it("lists who may sign in to the field app: id, name, type and team name, nothing else", async () => {
  const list = await new PeopleService(orm.em).signInList();
  expect(list.find((p) => p.id === "sophie")).toEqual({ id: "sophie", name: "Sophie Wendt", type: "Employee", team: "Property Management Berlin" });
  expect(list.find((p) => p.id === "kowalczyk")).toEqual({ id: "kowalczyk", name: "Haustechnik Kowalczyk", type: "Technician", team: "Property Management Berlin" });
  expect(list.every((p) => Object.keys(p).sort().join() === "id,name,team,type")).toBe(true);
  // Mixed-case names sort by the database's collation; capitalised names sort the same under any.
  const names = list.map((p) => p.name).filter((n) => /^\p{Lu}/u.test(n));
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
});
