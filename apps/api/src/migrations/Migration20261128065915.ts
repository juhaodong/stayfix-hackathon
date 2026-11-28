import { Migration } from '@mikro-orm/migrations';

export class Migration20261128065915 extends Migration {

  override name = 'Migration20261128065915';

  override up(): void | Promise<void> {
    this.addSql(`create table "floor_plan" ("id" varchar(255) not null, "unit_id" varchar(255) null, "building_id" varchar(255) null, "name" varchar(255) not null, "order" int not null, "shapes" jsonb not null, "underlay" jsonb null, "updated_by" varchar(255) not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "floor_plan_unit_id_index" on "floor_plan" ("unit_id");`);
    this.addSql(`create index "floor_plan_building_id_index" on "floor_plan" ("building_id");`);

    this.addSql(`create table "plan_marker" ("id" varchar(255) not null, "floor_id" varchar(255) not null, "kind" varchar(255) not null, "name" varchar(255) not null, "x" double precision not null, "y" double precision not null, "anchor" jsonb null, "note" text not null, "photo_id" varchar(255) null, "appliance_kind" varchar(255) null, "file_id" varchar(255) null, "visibility" varchar(255) not null, "aliases" jsonb not null, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "plan_marker_floor_id_index" on "plan_marker" ("floor_id");`);

    this.addSql(`alter table "floor_plan" add constraint "floor_plan_unit_id_foreign" foreign key ("unit_id") references "unit" ("id") on delete set null;`);
    this.addSql(`alter table "floor_plan" add constraint "floor_plan_building_id_foreign" foreign key ("building_id") references "building" ("id") on delete set null;`);

    this.addSql(`alter table "plan_marker" add constraint "plan_marker_floor_id_foreign" foreign key ("floor_id") references "floor_plan" ("id") on delete cascade;`);
    // a floor is an apartment's or its building's, never both, never neither.
    this.addSql(`alter table "floor_plan" add constraint "floor_plan_one_place_check" check (("unit_id" is null) <> ("building_id" is null));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "plan_marker" drop constraint "plan_marker_floor_id_foreign";`);

    this.addSql(`drop table if exists "floor_plan" cascade;`);
    this.addSql(`drop table if exists "plan_marker" cascade;`);
  }

}
