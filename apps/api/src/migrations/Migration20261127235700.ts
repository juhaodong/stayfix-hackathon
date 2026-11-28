import { Migration } from '@mikro-orm/migrations';

export class Migration20261127235700 extends Migration {

  override name = 'Migration20261127235700';

  override up(): void | Promise<void> {
    this.addSql(`create table "city" ("id" varchar(255) not null, "name" varchar(255) not null, "country" varchar(255) not null, "tz" varchar(255) not null, "lat" double precision not null, "lng" double precision not null, "zoom" double precision not null, primary key ("id"));`);
    this.addSql(`alter table "city" add constraint "city_name_unique" unique ("name");`);

    this.addSql(`create table "access_log" ("id" varchar(255) not null, "unit_id" varchar(255) not null, "staff_id" varchar(255) null, "which" varchar(255) not null, "kind" varchar(255) not null, "detail" text null, "reservation_id" varchar(255) null, "at" timestamptz not null, primary key ("id"));`);

    this.addSql(`create table "access_code" ("id" varchar(255) not null, "unit_id" varchar(255) not null, "which" varchar(255) not null, "cipher" text not null, "valid_from" timestamptz not null, "replaced_at" timestamptz null, "by" varchar(255) not null, primary key ("id"));`);

    this.addSql(`create table "unit_block" ("id" varchar(255) not null, "unit_id" varchar(255) not null, "from_day" varchar(255) not null, "to_day" varchar(255) not null, "reason" text not null, "by" varchar(255) not null, "created_at" timestamptz not null, "removed_at" timestamptz null, primary key ("id"));`);

    this.addSql(`alter table "building" add "city_id" varchar(255) null, add "entrance" text null;`);
    this.addSql(`alter table "building" add constraint "building_city_id_foreign" foreign key ("city_id") references "city" ("id") on delete set null;`);

    this.addSql(`alter table "access_log" add constraint "access_log_unit_id_foreign" foreign key ("unit_id") references "unit" ("id");`);

    this.addSql(`alter table "access_code" add constraint "access_code_unit_id_foreign" foreign key ("unit_id") references "unit" ("id");`);

    this.addSql(`alter table "unit_block" add constraint "unit_block_unit_id_foreign" foreign key ("unit_id") references "unit" ("id");`);

    this.addSql(`create index "access_code_unit_id_which_index" on "access_code" ("unit_id", "which");`);
    this.addSql(`create index "access_log_unit_id_at_index" on "access_log" ("unit_id", "at");`);
    // the codes leave the plaintext json for good. No data is moved: reseed to get them back
    // into access_code, encrypted.
    this.addSql(`update "unit" set "access" = "access" - 'code', "wifi" = "wifi" - 'password';`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "building" drop constraint "building_city_id_foreign";`);

    this.addSql(`drop table if exists "city" cascade;`);
    this.addSql(`drop table if exists "access_log" cascade;`);
    this.addSql(`drop table if exists "access_code" cascade;`);
    this.addSql(`drop table if exists "unit_block" cascade;`);

    this.addSql(`alter table "building" drop column "city_id", drop column "entrance";`);
  }

}
