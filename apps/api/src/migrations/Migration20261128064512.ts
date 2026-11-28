import { Migration } from '@mikro-orm/migrations';

export class Migration20261128064512 extends Migration {

  override name = 'Migration20261128064512';

  override up(): void | Promise<void> {
    this.addSql(`create table "apartment_file" ("id" varchar(255) not null, "unit_id" varchar(255) not null, "kind" varchar(255) not null, "title" varchar(255) not null, "subtitle" varchar(255) not null, "appliance_kind" varchar(255) null, "attachment_id" varchar(255) not null, "media_type" varchar(255) not null, "pages" int null, "version" int not null default 1, "lineage" varchar(255) not null, "replaced_by" varchar(255) null, "fixie_may_use" boolean not null default false, "uploaded_by" jsonb not null, "created_at" timestamptz not null, "removed_at" timestamptz null, primary key ("id"));`);
    this.addSql(`create index "apartment_file_unit_index" on "apartment_file" ("unit_id");`);

    this.addSql(`create table "file_chunk" ("id" varchar(255) not null, "file_id" varchar(255) not null, "page" int null, "text" text not null, primary key ("id"));`);
    this.addSql(`create index "file_chunk_file_index" on "file_chunk" ("file_id");`);
    this.addSql(`create index "file_chunk_tsv_index" on "file_chunk" using gin (to_tsvector('simple', "text"));`);

    this.addSql(`alter table "apartment_file" add constraint "apartment_file_unit_id_foreign" foreign key ("unit_id") references "unit" ("id");`);

    this.addSql(`alter table "file_chunk" add constraint "file_chunk_file_id_foreign" foreign key ("file_id") references "apartment_file" ("id");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "file_chunk" drop constraint "file_chunk_file_id_foreign";`);

    this.addSql(`drop table if exists "apartment_file" cascade;`);
    this.addSql(`drop table if exists "file_chunk" cascade;`);
  }

}
