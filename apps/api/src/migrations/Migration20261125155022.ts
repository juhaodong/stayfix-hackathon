import { Migration } from '@mikro-orm/migrations';

export class Migration20261125155022 extends Migration {

  override name = 'Migration20261125155022';

  override up(): void | Promise<void> {
    this.addSql(`create table "manager" ("id" varchar(255) not null, "name" varchar(255) not null, "kind" varchar(255) not null, primary key ("id"));`);
    // Existing apartments and teams are Arbio's until the next seed says otherwise.
    this.addSql(`insert into "manager" ("id", "name", "kind") values ('m_arbio', 'Arbio', 'first_party') on conflict do nothing;`);

    this.addSql(`alter table "team" add "manager_id" varchar(255) null;`);
    this.addSql(`update "team" set "manager_id" = 'm_arbio' where "manager_id" is null;`);
    this.addSql(`alter table "team" alter column "manager_id" set not null;`);
    this.addSql(`alter table "team" add constraint "team_manager_id_foreign" foreign key ("manager_id") references "manager" ("id");`);

    this.addSql(`alter table "unit" add "manager_id" varchar(255) null;`);
    this.addSql(`update "unit" set "manager_id" = 'm_arbio' where "manager_id" is null;`);
    this.addSql(`alter table "unit" alter column "manager_id" set not null;`);
    this.addSql(`alter table "unit" add constraint "unit_manager_id_foreign" foreign key ("manager_id") references "manager" ("id");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "team" drop constraint "team_manager_id_foreign";`);
    this.addSql(`alter table "unit" drop constraint "unit_manager_id_foreign";`);

    this.addSql(`drop table if exists "manager" cascade;`);

    this.addSql(`alter table "team" drop column "manager_id";`);

    this.addSql(`alter table "unit" drop column "manager_id";`);
  }

}
