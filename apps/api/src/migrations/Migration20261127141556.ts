import { Migration } from '@mikro-orm/migrations';

export class Migration20261127141556 extends Migration {

  override name = 'Migration20261127141556';

  override up(): void | Promise<void> {
    this.addSql(`alter table "message" add "round" varchar(255) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "message" drop column "round";`);
  }

}
