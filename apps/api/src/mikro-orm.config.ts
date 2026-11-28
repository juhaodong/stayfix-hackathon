import { Migrator } from "@mikro-orm/migrations";
import { defineConfig } from "@mikro-orm/postgresql";
import { entities } from "./entities/index.js";
import { env } from "./env.js";

export default defineConfig({
  clientUrl: env.databaseUrl,
  entities,
  extensions: [Migrator],
  migrations: {
    path: "dist/migrations",
    pathTs: "src/migrations",
    snapshot: false,
  },
  debug: process.env.MIKRO_ORM_DEBUG === "1",
});
