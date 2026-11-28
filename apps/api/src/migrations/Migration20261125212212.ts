import { Migration } from '@mikro-orm/migrations';

export class Migration20261125212212 extends Migration {

  override name = 'Migration20261125212212';

  override up(): void | Promise<void> {
    this.addSql(`alter table "conversation" add "members" jsonb null;`);

    this.addSql(`alter table "message" add "author" jsonb null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "conversation" drop column "members";`);

    this.addSql(`alter table "message" drop column "author";`);
  }

}
