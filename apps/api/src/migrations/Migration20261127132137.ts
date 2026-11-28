import { Migration } from '@mikro-orm/migrations';

export class Migration20261127132137 extends Migration {

  override name = 'Migration20261127132137';

  override up(): void | Promise<void> {
    this.addSql(`alter table "building" alter column "country" drop default;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "building" alter column "country" set default 'DE';`);
  }

}
