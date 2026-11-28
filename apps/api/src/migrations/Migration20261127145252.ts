import { Migration } from '@mikro-orm/migrations';

export class Migration20261127145252 extends Migration {

  override name = 'Migration20261127145252';

  override up(): void | Promise<void> {
    this.addSql(`alter table "message" add "round_at" bigint null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "message" drop column "round_at";`);
  }

}
