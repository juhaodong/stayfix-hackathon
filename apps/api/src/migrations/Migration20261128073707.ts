import { Migration } from '@mikro-orm/migrations';

export class Migration20261128073707 extends Migration {

  override name = 'Migration20261128073707';

  override up(): void | Promise<void> {
    this.addSql(`alter table "message" add "parts" jsonb null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "message" drop column "parts";`);
  }

}
