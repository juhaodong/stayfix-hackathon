import { Migration } from '@mikro-orm/migrations';

export class Migration20261127120549 extends Migration {

  override name = 'Migration20261127120549';

  override up(): void | Promise<void> {
    this.addSql(`alter table "message" add "cause" varchar(255) null, add "seq" bigserial;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "message" drop column "cause", drop column "seq";`);
  }

}
