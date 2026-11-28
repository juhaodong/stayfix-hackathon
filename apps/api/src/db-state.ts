/**
 * For the container's start-up (deploy/entrypoint.sh), next to `pnpm db:migrate` and `pnpm db:seed`:
 *   tsx src/db-state.ts wait    waits until Postgres answers (up to 60 s), exits 1 if it never does
 *   tsx src/db-state.ts empty   prints "seeded" when a whole seed has finished (the seed_state row),
 *                               else "empty": first start, or a seed that was interrupted
 */
import { MikroORM } from "@mikro-orm/postgresql";
import config from "./mikro-orm.config.js";
import { isSeeded } from "./seed/seed-state.js";

const command = process.argv[2];

async function connect(tries: number): Promise<MikroORM> {
  for (let attempt = 1; ; attempt++) {
    let orm: MikroORM | null = null;
    try {
      orm = await MikroORM.init(config);
      await orm.em.getConnection().execute("select 1");
      return orm;
    } catch (err) {
      // init can succeed and the query fail: close the pool, or it keeps the process alive.
      await orm?.close().catch(() => {});
      if (attempt >= tries) throw err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

if (command === "wait") {
  const orm = await connect(60);
  await orm.close();
  console.log("database is up");
} else if (command === "empty") {
  const orm = await connect(1);
  // Run after the migrations. The marker is written only when a whole seed finished (seed/seed-state.ts).
  const loaded = await isSeeded(orm.em);
  await orm.close();
  console.log(loaded ? "seeded" : "empty");
} else {
  console.error("usage: tsx src/db-state.ts wait|empty");
  process.exit(2);
}
