import { Migration } from '@mikro-orm/migrations';

export class Migration20261128000230 extends Migration {

  override name = 'Migration20261128000230';

  override up(): void | Promise<void> {
    this.addSql(`create table "staff" ("id" varchar(255) not null, "name" varchar(255) not null, "avatar_url" varchar(255) null, "via" varchar(255) null, "hours" jsonb null, "share_location" boolean not null default false, primary key ("id"));`);

    this.addSql(`create table "team_member" ("team_id" varchar(255) not null, "staff_id" varchar(255) not null, "role" varchar(255) not null default 'member', "on_duty" boolean not null default false, primary key ("team_id", "staff_id"));`);

    // A demo database is rebuilt by the seed; positions are transient and name no colleague row yet.
    this.addSql(`delete from "staff_location";`);
    this.addSql(`alter table "staff_location" drop column "sharing", drop column "shift_until";`);
    this.addSql(`alter table "staff_location" add constraint "staff_location_staff_id_foreign" foreign key ("staff_id") references "staff" ("id") on update cascade on delete cascade;`);

    this.addSql(`alter table "team" drop column "people", drop column "lead_id", drop column "on_duty_id";`);

    this.addSql(`alter table "team_member" add constraint "team_member_team_id_foreign" foreign key ("team_id") references "team" ("id") on update cascade on delete cascade;`);
    this.addSql(`alter table "team_member" add constraint "team_member_staff_id_foreign" foreign key ("staff_id") references "staff" ("id") on update cascade on delete cascade;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "staff_location" drop constraint "staff_location_staff_id_foreign";`);
    this.addSql(`alter table "team_member" drop constraint "team_member_staff_id_foreign";`);

    this.addSql(`drop table if exists "staff" cascade;`);
    this.addSql(`drop table if exists "team_member" cascade;`);

    this.addSql(`alter table "staff_location" add "sharing" bool not null default false, add "shift_until" timestamptz(6) null;`);

    this.addSql(`alter table "team" add "people" jsonb null, add "lead_id" varchar(255) null, add "on_duty_id" varchar(255) null;`);
  }

}
