import { Migration } from '@mikro-orm/migrations';

export class Migration20261128125053 extends Migration {

  override name = 'Migration20261128125053';

  override up(): void | Promise<void> {
    this.addSql(`drop table if exists "slack_message" cascade;`);

    this.addSql(`alter table "staff" drop column "via";`);

    this.addSql(`alter table "team" drop column "slack_channel";`);

    this.addSql(`alter table "conversation_member" drop column "via";`);
  }

  override down(): void | Promise<void> {
    this.addSql(`create table "slack_message" ("id" varchar(255) not null, "ticket_id" varchar(255) not null, "channel" varchar(255) not null, "ts" varchar(255) not null, "created_at" timestamptz(6) not null, primary key ("id"));`);
    this.addSql(`alter table "slack_message" add constraint "slack_message_ticket_id_unique" unique ("ticket_id");`);

    this.addSql(`alter table "conversation_member" add "via" varchar(255) null;`);

    this.addSql(`alter table "staff" add "via" varchar(255) null;`);

    this.addSql(`alter table "team" add "slack_channel" varchar(255) null;`);
  }

}
