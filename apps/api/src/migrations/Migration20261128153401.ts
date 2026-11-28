import { Migration } from '@mikro-orm/migrations';

export class Migration20261128153401 extends Migration {

  override name = 'Migration20261128153401';

  override up(): void | Promise<void> {
    this.addSql(`alter table "staff_location" add "on_the_way_to" varchar(255) null, add "on_the_way_until" timestamptz null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "staff_location" drop column "on_the_way_to", drop column "on_the_way_until";`);
  }

}
