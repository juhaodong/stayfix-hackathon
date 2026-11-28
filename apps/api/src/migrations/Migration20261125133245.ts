import { Migration } from '@mikro-orm/migrations';

export class Migration20261125133245 extends Migration {

  override name = 'Migration20261125133245';

  override up(): void | Promise<void> {
    this.addSql(`create table "owner" ("id" varchar(255) not null, "name" varchar(255) not null, "email" varchar(255) not null, "language" varchar(255) not null, "approval_limit_eur" int not null, primary key ("id"));`);

    // Existing apartments get a placeholder owner until the next seed brings the real ones.
    this.addSql(`insert into "owner" ("id", "name", "email", "language", "approval_limit_eur") values ('o_unknown', 'Unknown owner', 'owner@example.com', 'de', 0) on conflict do nothing;`);
    this.addSql(`alter table "unit" add "owner_id" varchar(255) null;`);
    this.addSql(`update "unit" set "owner_id" = 'o_unknown' where "owner_id" is null;`);
    this.addSql(`alter table "unit" alter column "owner_id" set not null;`);
    this.addSql(`alter table "unit" add constraint "unit_owner_id_foreign" foreign key ("owner_id") references "owner" ("id");`);

    this.addSql(`alter table "ticket" add "cost_estimate_eur" int null, add "owner_approval" jsonb null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "unit" drop constraint "unit_owner_id_foreign";`);

    this.addSql(`drop table if exists "owner" cascade;`);

    this.addSql(`alter table "ticket" drop column "cost_estimate_eur", drop column "owner_approval";`);

    this.addSql(`alter table "unit" drop column "owner_id";`);
  }

}
