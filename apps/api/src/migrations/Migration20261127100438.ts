import { Migration } from '@mikro-orm/migrations';

export class Migration20261127100438 extends Migration {

  override name = 'Migration20261127100438';

  override up(): void | Promise<void> {
    this.addSql(`alter table "playbook_revision" add "restored_from" varchar(255) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "playbook_revision" drop column "restored_from";`);
  }

}
