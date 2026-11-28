import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, expect, it } from "vitest";
import { PeopleService } from "../src/read/people.service.js";
import { createTeam, createTestOrm, resetDb } from "./db.js";

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
  await resetDb(orm);
  const em = orm.em.fork();
  await createTeam(em, { manager: "m_arbio", id: "t_m", kind: "maintenance", name: "Maintenance Berlin", city: "Berlin", people: [{ id: "tom", name: "Tom Weber" }] });
  await em.flush();
});
afterAll(async () => {
  await orm?.close();
});

it("lists colleagues for the technician app's mock sign-in: id, name and team name, nothing else", async () => {
  const list = await new PeopleService(orm.em).signInList();
  expect(list.find((p) => p.id === "tom")).toEqual({ id: "tom", name: "Tom Weber", team: "Maintenance Berlin" });
  expect(list.every((p) => Object.keys(p).sort().join() === "id,name,team")).toBe(true);
  expect(list.map((p) => p.name)).toEqual([...list.map((p) => p.name)].sort((a, b) => a.localeCompare(b)));
});
