import { Migration } from '@mikro-orm/migrations';

export class Migration20261125125544 extends Migration {

  override name = 'Migration20261125125544';

  override up(): void | Promise<void> {
    this.addSql(`create table "attachment" ("id" varchar(255) not null, "conversation_id" varchar(255) not null, "media_type" varchar(255) not null, "size" int not null, "data" bytea not null, "created_at" timestamptz not null, primary key ("id"));`);

    this.addSql(`alter table "message" add "attachments" jsonb null;`);

    this.addSql(`alter table "attachment" add constraint "attachment_conversation_id_foreign" foreign key ("conversation_id") references "conversation" ("id");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "attachment" cascade;`);

    this.addSql(`alter table "message" drop column "attachments";`);
  }

}
