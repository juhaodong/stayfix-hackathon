import { Migration } from '@mikro-orm/migrations';

export class Migration20261126185638 extends Migration {

  override name = 'Migration20261126185638';

  override up(): void | Promise<void> {
    this.addSql(`create index "message_conversation_created_index" on "message" ("conversation_id", "created_at");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop index "message_conversation_created_index";`);
  }

}
