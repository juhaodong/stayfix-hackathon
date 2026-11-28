import { Migration } from '@mikro-orm/migrations';

export class Migration20261128170000 extends Migration {

  override name = 'Migration20261128170000';

  override up(): void | Promise<void> {
    this.addSql(`alter table "message" add "call_id" varchar(255) null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "message" drop column "call_id";`);
  }

}
