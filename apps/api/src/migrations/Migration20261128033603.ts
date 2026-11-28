import { Migration } from '@mikro-orm/migrations';

export class Migration20261128033603 extends Migration {

  override name = 'Migration20261128033603';

  override up(): void | Promise<void> {
    this.addSql(`create table "conversation_member" ("id" varchar(255) not null, "conversation_id" varchar(255) not null, "kind" varchar(255) not null, "staff_id" varchar(255) null, "agent_id" varchar(255) null, "role" varchar(255) null, "answering" boolean not null default false, "via" varchar(255) null, "joined_at" timestamptz not null, "left_at" timestamptz null, primary key ("id"));`);
    this.addSql(`create index "conversation_member_conversation_index" on "conversation_member" ("conversation_id");`);

    this.addSql(`alter table "conversation" drop column "assignee_id", drop column "assignee_name", drop column "members";`);

    this.addSql(`alter table "conversation_member" add constraint "conversation_member_conversation_id_foreign" foreign key ("conversation_id") references "conversation" ("id") on delete cascade;`);
    this.addSql(`alter table "conversation_member" add constraint "conversation_member_staff_id_foreign" foreign key ("staff_id") references "staff" ("id") on delete set null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "conversation_member" cascade;`);

    this.addSql(`alter table "conversation" add "assignee_id" varchar(255) null, add "assignee_name" varchar(255) null, add "members" jsonb null;`);
  }

}
