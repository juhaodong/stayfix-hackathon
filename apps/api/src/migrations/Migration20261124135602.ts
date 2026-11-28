import { Migration } from '@mikro-orm/migrations';

export class Migration20261124135602 extends Migration {

  override name = 'Migration20261124135602';

  override up(): void | Promise<void> {
    this.addSql(`alter table "ticket" add "sla_breached_at" timestamptz null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "ticket" drop column "sla_breached_at";`);
  }

}
