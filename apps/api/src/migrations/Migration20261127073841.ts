import { Migration } from '@mikro-orm/migrations';

export class Migration20261127073841 extends Migration {

  override name = 'Migration20261127073841';

  override up(): void | Promise<void> {
    this.addSql(`create table "seed_state" ("id" varchar(255) not null, "finished_at" timestamptz not null, primary key ("id"));`);
    // A database seeded before this table existed counts as seeded: the production entrypoint
    // must never wipe it. A fresh database has no apartments here, so nothing is inserted.
    this.addSql(`insert into "seed_state" ("id", "finished_at") select 'demo', now() where exists (select 1 from "unit");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "seed_state" cascade;`);
  }

}
