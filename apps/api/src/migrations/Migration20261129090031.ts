import { Migration } from '@mikro-orm/migrations';

export class Migration20261129090031 extends Migration {

  override name = 'Migration20261129090031';

  override up(): void | Promise<void> {
    this.addSql(`alter table "city" drop column "fixie";`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "city" add "fixie" jsonb null;`);
  }

}
