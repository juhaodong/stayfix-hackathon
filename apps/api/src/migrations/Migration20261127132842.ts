import { Migration } from '@mikro-orm/migrations';

export class Migration20261127132842 extends Migration {

  override name = 'Migration20261127132842';

  override up(): void | Promise<void> {
    this.addSql(`alter table "document" add "ask_reason" text null, add "ask_facts" text null, add "undelivered" int null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "document" drop column "ask_reason", drop column "ask_facts", drop column "undelivered";`);
  }

}
