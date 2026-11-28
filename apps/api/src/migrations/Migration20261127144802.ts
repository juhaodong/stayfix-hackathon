import { Migration } from '@mikro-orm/migrations';

export class Migration20261127144802 extends Migration {

  override name = 'Migration20261127144802';

  override up(): void | Promise<void> {
    this.addSql(`alter table "message" add "answers_message_id" varchar(255) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "message" drop column "answers_message_id";`);
  }

}
