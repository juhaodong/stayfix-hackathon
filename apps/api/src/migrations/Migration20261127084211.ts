import { Migration } from '@mikro-orm/migrations';

export class Migration20261127084211 extends Migration {

  override name = 'Migration20261127084211';

  override up(): void | Promise<void> {
    this.addSql(`alter table "message" add "kind" varchar(255) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "message" drop column "kind";`);
  }

}
