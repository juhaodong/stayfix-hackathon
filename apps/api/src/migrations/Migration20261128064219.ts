import { Migration } from '@mikro-orm/migrations';

export class Migration20261128064219 extends Migration {

  override name = 'Migration20261128064219';

  override up(): void | Promise<void> {
    this.addSql(`alter table "playbook_proposal" add "written_with" varchar(255) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "playbook_proposal" drop column "written_with";`);
  }

}
