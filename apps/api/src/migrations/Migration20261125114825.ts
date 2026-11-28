import { Migration } from '@mikro-orm/migrations';

export class Migration20261125114825 extends Migration {

  override name = 'Migration20261125114825';

  override up(): void | Promise<void> {
    this.addSql(`create table "ticket_suggestion" ("id" varchar(255) not null, "case_id" varchar(255) not null, "ticket_id" varchar(255) null, "change" jsonb not null, "reason" text not null, "status" varchar(255) not null, "created_by" jsonb not null, "created_at" timestamptz not null, "resolved_by" jsonb null, "resolved_at" timestamptz null, "result_ticket_id" varchar(255) null, primary key ("id"));`);
    this.addSql(`create index "ticket_suggestion_status_index" on "ticket_suggestion" ("status");`);

    this.addSql(`alter table "ticket_suggestion" add constraint "ticket_suggestion_case_id_foreign" foreign key ("case_id") references "guest_case" ("id");`);
    this.addSql(`alter table "ticket_suggestion" add constraint "ticket_suggestion_ticket_id_foreign" foreign key ("ticket_id") references "ticket" ("id") on delete set null;`);
    this.addSql(`alter table "ticket_suggestion" add constraint "ticket_suggestion_result_ticket_id_foreign" foreign key ("result_ticket_id") references "ticket" ("id") on delete set null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "ticket_suggestion" cascade;`);
  }

}
