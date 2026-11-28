import { Migration } from '@mikro-orm/migrations';

export class Migration20261124135801 extends Migration {

  override name = 'Migration20261124135801';

  override up(): void | Promise<void> {
    this.addSql(`create table "slack_message" ("id" varchar(255) not null, "ticket_id" varchar(255) not null, "channel" varchar(255) not null, "ts" varchar(255) not null, "created_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "slack_message" add constraint "slack_message_ticket_id_unique" unique ("ticket_id");`);

    this.addSql(`alter table "ticket" drop column "slack_ts";`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "slack_message" cascade;`);

    this.addSql(`alter table "ticket" add "slack_ts" varchar(255) null;`);
  }

}
