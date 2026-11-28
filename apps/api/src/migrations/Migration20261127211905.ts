import { Migration } from '@mikro-orm/migrations';

export class Migration20261127211905 extends Migration {

  override name = 'Migration20261127211905';

  override up(): void | Promise<void> {
    this.addSql(`create table "staff_location" ("staff_id" varchar(255) not null, "sharing" boolean not null default false, "lat" double precision null, "lng" double precision null, "accuracy" double precision null, "at" timestamptz null, "shift_until" timestamptz null, primary key ("staff_id"));`);

    this.addSql(`alter table "building" add "lat" double precision null, add "lng" double precision null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "staff_location" cascade;`);

    this.addSql(`alter table "building" drop column "lat", drop column "lng";`);
  }

}
