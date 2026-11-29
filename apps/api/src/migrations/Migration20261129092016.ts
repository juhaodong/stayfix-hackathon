import { Migration } from '@mikro-orm/migrations';

export class Migration20261129092016 extends Migration {

  override name = 'Migration20261129092016';

  override up(): void | Promise<void> {
    this.addSql(`alter table "smart_lock" add "door_state" varchar(255) not null default 'closed';`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "smart_lock" drop column "door_state";`);
  }

}
