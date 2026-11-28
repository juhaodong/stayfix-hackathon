import { Migration } from '@mikro-orm/migrations';

export class Migration20261128160447 extends Migration {

  override name = 'Migration20261128160447';

  override up(): void | Promise<void> {
    this.addSql(`create table "appointment" ("id" varchar(255) not null, "ticket_id" varchar(255) not null, "case_id" varchar(255) null, "person_id" varchar(255) null, "start" timestamptz null, "end" timestamptz null, "options" jsonb null, "entry" varchar(255) null, "entry_asked" boolean not null default false, "nobody_stays" boolean not null default false, "status" varchar(255) not null, "note" varchar(255) null, "reminded_at" timestamptz null, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "appointment" add constraint "appointment_ticket_id_unique" unique ("ticket_id");`);
    this.addSql(`create index "appointment_status_index" on "appointment" ("status");`);

    this.addSql(`alter table "message" add "replies" jsonb null;`);

    this.addSql(`alter table "appointment" add constraint "appointment_ticket_id_foreign" foreign key ("ticket_id") references "ticket" ("id");`);
    this.addSql(`alter table "appointment" add constraint "appointment_case_id_foreign" foreign key ("case_id") references "guest_case" ("id") on delete set null;`);
    this.addSql(`alter table "appointment" add constraint "appointment_person_id_foreign" foreign key ("person_id") references "person" ("id") on delete set null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "appointment" cascade;`);

    this.addSql(`alter table "message" drop column "replies";`);
  }

}
