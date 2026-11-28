import { Migration } from '@mikro-orm/migrations';

export class Migration20261128183341 extends Migration {

  override name = 'Migration20261128183341';

  override up(): void | Promise<void> {
    this.addSql(`drop table if exists "document" cascade;`);

    this.addSql(`alter table "reservation_charge" rename column "document_id" to "decision_id";`);

    this.addSql(`drop index "decision_document_id_index";`);
    this.addSql(`alter table "decision" drop column "document_id";`);
    this.addSql(`alter table "decision" add "title" varchar(255) not null default '', add "currency" varchar(255) not null default 'EUR', add "already_cents" int null;`);
    this.addSql(`update "decision" set "title" = case when "kind" = 'refund' then 'Refund' else 'Repair cost' end where "title" = '';`);
    this.addSql(`alter table "decision" alter column "title" drop default;`);
    this.addSql(`update "guest_case" set "kind" = 'problem' where "kind" = 'document_request';`);
  }

  override down(): void | Promise<void> {
    this.addSql(`create table "document" ("id" varchar(255) not null, "case_id" varchar(255) null, "unit_id" varchar(255) null, "reservation_id" varchar(255) null, "kind" varchar(255) not null, "serial" int4 not null default 1, "ref" varchar(255) not null, "status" varchar(255) not null, "audience" varchar(255) not null, "title" varchar(255) not null, "line" text not null, "body" jsonb not null, "created_by" jsonb not null, "created_at" timestamptz(6) not null, "updated_at" timestamptz(6) not null, "sent_at" timestamptz(6) null, "signed_at" timestamptz(6) null, "decided_by" jsonb null, "decided_at" timestamptz(6) null, "reminded_at" timestamptz(6) null, "waiting_since" timestamptz(6) null, "amount_cents" int4 null, "delivered" int4 null, "waiting_for" jsonb null, "decision_id" varchar(255) null, "undelivered" int4 null, primary key ("id"));`);
    this.addSql(`create unique index "document_case_kind_serial_unique" on "document" ("case_id", "kind", "serial") where case_id IS NOT NULL;`);
    this.addSql(`create index "document_unit_index" on "document" ("unit_id");`);

    this.addSql(`alter table "decision" drop column "title", drop column "currency", drop column "already_cents";`);
    this.addSql(`alter table "decision" add "document_id" varchar(255) null;`);
    this.addSql(`create index "decision_document_id_index" on "decision" ("document_id");`);

    this.addSql(`alter table "reservation_charge" rename column "decision_id" to "document_id";`);

    this.addSql(`alter table "document" add constraint "document_case_id_foreign" foreign key ("case_id") references "guest_case" ("id") on update no action on delete set null;`);
    this.addSql(`alter table "document" add constraint "document_decision_id_foreign" foreign key ("decision_id") references "decision" ("id") on update no action on delete set null;`);
    this.addSql(`alter table "document" add constraint "document_reservation_id_foreign" foreign key ("reservation_id") references "reservation" ("id") on update no action on delete set null;`);
    this.addSql(`alter table "document" add constraint "document_unit_id_foreign" foreign key ("unit_id") references "unit" ("id") on update no action on delete set null;`);
  }

}
