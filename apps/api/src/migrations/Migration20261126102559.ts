import { Migration } from '@mikro-orm/migrations';

export class Migration20261126102559 extends Migration {

  override name = 'Migration20261126102559';

  override up(): void | Promise<void> {
    this.addSql(`create table "document" ("id" varchar(255) not null, "case_id" varchar(255) null, "unit_id" varchar(255) null, "reservation_id" varchar(255) null, "kind" varchar(255) not null, "serial" int not null default 1, "ref" varchar(255) not null, "status" varchar(255) not null, "audience" varchar(255) not null, "title" varchar(255) not null, "line" text not null, "body" jsonb not null, "created_by" jsonb not null, "created_at" timestamptz not null, "updated_at" timestamptz not null, "sent_at" timestamptz null, "signed_at" timestamptz null, "decided_by" jsonb null, "decided_at" timestamptz null, "reminded_at" timestamptz null, "amount_cents" int null, "delivered" int null, primary key ("id"));`);
    this.addSql(`create index "document_unit_index" on "document" ("unit_id");`);
    this.addSql(`create unique index document_case_kind_serial_unique on document (case_id, kind, serial) where case_id is not null;`);

    this.addSql(`alter table "building" add "service_companies" jsonb null;`);

    this.addSql(`alter table "owner" add "emergency_rule" text null, add "contract_ends_on" varchar(255) null, add "who_pays" text null, add "insurer" varchar(255) null, add "policy_number" varchar(255) null;`);

    this.addSql(`alter table "document" add constraint "document_case_id_foreign" foreign key ("case_id") references "guest_case" ("id") on delete set null;`);
    this.addSql(`alter table "document" add constraint "document_unit_id_foreign" foreign key ("unit_id") references "unit" ("id") on delete set null;`);
    this.addSql(`alter table "document" add constraint "document_reservation_id_foreign" foreign key ("reservation_id") references "reservation" ("id") on delete set null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "document" cascade;`);

    this.addSql(`alter table "building" drop column "service_companies";`);

    this.addSql(`alter table "owner" drop column "emergency_rule", drop column "contract_ends_on", drop column "who_pays", drop column "insurer", drop column "policy_number";`);
  }

}
