import { Migration } from '@mikro-orm/migrations';

export class Migration20261127103448 extends Migration {

  override name = 'Migration20261127103448';

  override up(): void | Promise<void> {
    this.addSql(`create table "translation" ("id" varchar(255) not null, "lang" varchar(255) not null, "source" text not null, "text" text not null, "created_at" timestamptz not null, primary key ("id"));`);

    this.addSql(`alter table "conversation" add "language" varchar(255) null;`);

    this.addSql(`alter table "message" add "lang" varchar(255) null, add "text_en" text null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "translation" cascade;`);

    this.addSql(`alter table "conversation" drop column "language";`);

    this.addSql(`alter table "message" drop column "lang", drop column "text_en";`);
  }

}
