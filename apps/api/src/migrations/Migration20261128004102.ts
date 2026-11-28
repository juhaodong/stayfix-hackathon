import { Migration } from '@mikro-orm/migrations';

export class Migration20261128004102 extends Migration {

  override name = 'Migration20261128004102';

  override up(): void | Promise<void> {
    this.addSql(`alter table "access_log" add constraint "access_log_staff_id_foreign" foreign key ("staff_id") references "staff" ("id") on delete set null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "access_log" drop constraint "access_log_staff_id_foreign";`);
  }

}
