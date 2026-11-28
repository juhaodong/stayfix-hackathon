import { Migration } from '@mikro-orm/migrations';

export class Migration20261128053155 extends Migration {

  override name = 'Migration20261128053155';

  override up(): void | Promise<void> {
    this.addSql(`alter table "building" add "district" varchar(255) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "building" drop column "district";`);
  }

}
