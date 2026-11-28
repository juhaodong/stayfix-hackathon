import { Migration } from '@mikro-orm/migrations';

export class Migration20261127210028 extends Migration {

  override name = 'Migration20261127210028';

  override up(): void | Promise<void> {
    this.addSql(`alter table "message" add "private_to" varchar(255) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "message" drop column "private_to";`);
  }

}
