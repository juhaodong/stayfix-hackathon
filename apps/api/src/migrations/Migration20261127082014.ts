import { Migration } from '@mikro-orm/migrations';

export class Migration20261127082014 extends Migration {

  override name = 'Migration20261127082014';

  override up(): void | Promise<void> {
    this.addSql(`alter table "manager" add "on_duty_phone" varchar(255) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "manager" drop column "on_duty_phone";`);
  }

}
