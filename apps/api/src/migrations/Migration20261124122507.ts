import { Migration } from '@mikro-orm/migrations';

export class Migration20261124122507 extends Migration {

  override name = 'Migration20261124122507';

  override up(): void | Promise<void> {
    this.addSql(`create table "building" ("id" varchar(255) not null, "name" varchar(255) not null, "city" varchar(255) not null, "address" varchar(255) not null, primary key ("id"));`);

    this.addSql(`create table "domain_event" ("id" varchar(255) not null, "type" varchar(255) not null, "at" timestamptz not null, "actor" jsonb not null, "ticket_id" varchar(255) null, "case_id" varchar(255) null, "payload" jsonb not null, primary key ("id"));`);
    this.addSql(`create index "domain_event_ticket_id_index" on "domain_event" ("ticket_id");`);
    this.addSql(`create index "domain_event_case_id_index" on "domain_event" ("case_id");`);

    this.addSql(`create table "team" ("id" varchar(255) not null, "kind" varchar(255) not null, "name" varchar(255) not null, "city" varchar(255) null, "slack_channel" varchar(255) null, primary key ("id"));`);

    this.addSql(`create table "unit" ("id" varchar(255) not null, "code" varchar(255) not null, "name" varchar(255) not null, "building_id" varchar(255) not null, "city" varchar(255) not null, "floor" int not null, "bedrooms" int not null, "max_guests" int not null, "access" jsonb not null, "wifi" jsonb not null, "appliances" jsonb not null, "house_rules" jsonb not null, "notes" text null, primary key ("id"));`);
    this.addSql(`alter table "unit" add constraint "unit_code_unique" unique ("code");`);

    this.addSql(`create table "reservation" ("id" varchar(255) not null, "code" varchar(255) not null, "unit_id" varchar(255) not null, "guest" jsonb not null, "check_in" timestamptz not null, "check_out" timestamptz not null, "guests" int not null, "channel" varchar(255) not null, "status" varchar(255) not null, "purpose" varchar(255) not null, primary key ("id"));`);
    this.addSql(`alter table "reservation" add constraint "reservation_code_unique" unique ("code");`);

    this.addSql(`create table "conversation" ("id" varchar(255) not null, "reservation_id" varchar(255) not null, "channel" varchar(255) not null, "mode" varchar(255) not null, "assignee_id" varchar(255) null, "created_at" timestamptz not null, primary key ("id"));`);

    this.addSql(`create table "message" ("id" varchar(255) not null, "conversation_id" varchar(255) not null, "role" varchar(255) not null, "text" text not null, "internal" boolean not null default false, "created_at" timestamptz not null, primary key ("id"));`);

    this.addSql(`create table "guest_case" ("id" varchar(255) not null, "conversation_id" varchar(255) not null, "reservation_id" varchar(255) not null, "unit_id" varchar(255) not null, "case_type" varchar(255) not null, "severity" varchar(255) not null, "status" varchar(255) not null, "summary" text not null, "guest_status" text null, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);

    this.addSql(`create table "ticket" ("id" varchar(255) not null, "key" varchar(255) not null, "case_id" varchar(255) null, "title" varchar(255) not null, "description" text not null, "team" varchar(255) not null, "assignee" varchar(255) null, "scope" jsonb not null, "status" varchar(255) not null, "priority" varchar(255) not null, "due_at" timestamptz null, "eta" timestamptz null, "playbook_step" varchar(255) null, "created_by" jsonb not null, "slack_ts" varchar(255) null, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "ticket" add constraint "ticket_key_unique" unique ("key");`);

    this.addSql(`alter table "unit" add constraint "unit_building_id_foreign" foreign key ("building_id") references "building" ("id");`);

    this.addSql(`alter table "reservation" add constraint "reservation_unit_id_foreign" foreign key ("unit_id") references "unit" ("id");`);

    this.addSql(`alter table "conversation" add constraint "conversation_reservation_id_foreign" foreign key ("reservation_id") references "reservation" ("id");`);

    this.addSql(`alter table "message" add constraint "message_conversation_id_foreign" foreign key ("conversation_id") references "conversation" ("id");`);

    this.addSql(`alter table "guest_case" add constraint "guest_case_conversation_id_foreign" foreign key ("conversation_id") references "conversation" ("id");`);
    this.addSql(`alter table "guest_case" add constraint "guest_case_reservation_id_foreign" foreign key ("reservation_id") references "reservation" ("id");`);
    this.addSql(`alter table "guest_case" add constraint "guest_case_unit_id_foreign" foreign key ("unit_id") references "unit" ("id");`);

    this.addSql(`alter table "ticket" add constraint "ticket_case_id_foreign" foreign key ("case_id") references "guest_case" ("id") on delete set null;`);
  }

}
