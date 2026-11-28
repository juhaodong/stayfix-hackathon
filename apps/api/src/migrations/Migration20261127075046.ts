import { Migration } from '@mikro-orm/migrations';

export class Migration20261127075046 extends Migration {

  override name = 'Migration20261127075046';

  override up(): void | Promise<void> {
    this.addSql(`alter table "ticket" add "eta_missed_for" timestamptz null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "ticket" drop column "eta_missed_for";`);
  }

}
