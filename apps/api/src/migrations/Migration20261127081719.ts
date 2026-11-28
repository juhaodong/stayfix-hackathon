import { Migration } from '@mikro-orm/migrations';

export class Migration20261127081719 extends Migration {

  override name = 'Migration20261127081719';

  override up(): void | Promise<void> {
    this.addSql(`alter table "ticket" add "handover_kind" varchar(255) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "ticket" drop column "handover_kind";`);
  }

}
