/**
 * Load the data pack (data/*.json) into Postgres (wipes the domain tables first).
 *   pnpm db:seed   (then demo-seed.ts adds the background work)
 */
import "./start-clock.js";
import { MikroORM } from "@mikro-orm/postgresql";
import config from "./mikro-orm.config.js";
import { seedBase } from "./seed/base.js";

const orm = await MikroORM.init(config);
const n = await seedBase(orm);
console.log(`seeded ${n.cities} cities, ${n.properties} properties, ${n.buildings} buildings, ${n.units} units, ${n.reservations} reservations, ${n.people} people, ${n.jobs} jobs`);
await orm.close();
