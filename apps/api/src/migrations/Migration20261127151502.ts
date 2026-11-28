import { Migration } from '@mikro-orm/migrations';

export class Migration20261127151502 extends Migration {

  override name = 'Migration20261127151502';

  override up(): void | Promise<void> {
    this.addSql(`alter table "translation" add "manual" boolean not null default false, add "context" text null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "translation" drop column "manual", drop column "context";`);
  }

}
