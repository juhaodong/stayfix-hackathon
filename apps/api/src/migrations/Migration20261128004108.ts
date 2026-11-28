import { Migration } from '@mikro-orm/migrations';

export class Migration20261128004108 extends Migration {

  override name = 'Migration20261128004108';

  override up(): void | Promise<void> {
    this.addSql(`create table "reservation_charge" ("id" varchar(255) not null, "reservation_id" varchar(255) not null, "kind" varchar(255) not null, "title" varchar(255) not null, "amount_cents" int not null, "status" varchar(255) not null, "document_id" varchar(255) null, "at" timestamptz not null, primary key ("id"));`);

    this.addSql(`create table "decision" ("id" varchar(255) not null, "kind" varchar(255) not null, "case_id" varchar(255) null, "ticket_id" varchar(255) null, "document_id" varchar(255) null, "reservation_id" varchar(255) null, "decider" varchar(255) not null, "decider_id" varchar(255) null, "waiting_for" jsonb not null default '[]', "asked_by" jsonb not null, "asked_at" timestamptz not null, "limit_cents" int null, "amount_cents" int not null, "reason" text not null, "facts" text null, "due_at" timestamptz null, "status" varchar(255) not null, "outcome" varchar(255) null, "note" text null, "decided_by" jsonb null, "decided_at" timestamptz null, "reminded_at" timestamptz null, primary key ("id"));`);
    this.addSql(`create index "decision_ticket_id_index" on "decision" ("ticket_id");`);
    this.addSql(`create index "decision_document_id_index" on "decision" ("document_id");`);
    this.addSql(`create index "decision_reservation_id_index" on "decision" ("reservation_id");`);
    this.addSql(`create index "decision_status_index" on "decision" ("status");`);

    this.addSql(`alter table "guest_case" drop column "case_type";`);
    this.addSql(`alter table "guest_case" add "kind" varchar(255) not null default 'problem', add "playbook_id" varchar(255) null, add "playbook_revision" int null, add "playbook_trace" jsonb null;`);

    this.addSql(`alter table "ticket" drop column "owner_approval";`);
    this.addSql(`alter table "ticket" add "owner_decision_id" varchar(255) null;`);
    this.addSql(`alter table "ticket" add constraint "ticket_owner_decision_id_foreign" foreign key ("owner_decision_id") references "decision" ("id") on delete set null;`);

    this.addSql(`alter table "document" drop column "asked_by", drop column "asked_at", drop column "lead_by", drop column "lead_note", drop column "ask_reason", drop column "ask_facts";`);
    this.addSql(`alter table "document" add "decision_id" varchar(255) null;`);
    this.addSql(`alter table "document" add constraint "document_decision_id_foreign" foreign key ("decision_id") references "decision" ("id") on delete set null;`);

    this.addSql(`alter table "reservation_charge" add constraint "reservation_charge_reservation_id_foreign" foreign key ("reservation_id") references "reservation" ("id");`);

    this.addSql(`alter table "decision" add constraint "decision_case_id_foreign" foreign key ("case_id") references "guest_case" ("id") on delete set null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "ticket" drop constraint "ticket_owner_decision_id_foreign";`);
    this.addSql(`alter table "document" drop constraint "document_decision_id_foreign";`);

    this.addSql(`drop table if exists "reservation_charge" cascade;`);
    this.addSql(`drop table if exists "decision" cascade;`);

    this.addSql(`alter table "document" drop column "decision_id";`);
    this.addSql(`alter table "document" add "asked_by" jsonb null, add "asked_at" timestamptz(6) null, add "lead_by" jsonb null, add "lead_note" text null, add "ask_reason" text null, add "ask_facts" text null;`);

    this.addSql(`alter table "guest_case" drop column "kind", drop column "playbook_id", drop column "playbook_revision", drop column "playbook_trace";`);
    this.addSql(`alter table "guest_case" add "case_type" varchar(255) not null;`);

    this.addSql(`alter table "ticket" drop column "owner_decision_id";`);
    this.addSql(`alter table "ticket" add "owner_approval" jsonb null;`);
  }

}
