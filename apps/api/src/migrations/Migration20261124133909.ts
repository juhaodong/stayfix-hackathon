import { Migration } from '@mikro-orm/migrations';

export class Migration20261124133909 extends Migration {

  override name = 'Migration20261124133909';

  override up(): void | Promise<void> {
    this.addSql(`alter table "conversation" add "assignee_name" varchar(255) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "conversation" drop column "assignee_name";`);
  }

}
