import { Migration } from '@mikro-orm/migrations';

export class Migration20261127131636 extends Migration {

  override name = 'Migration20261127131636';

  override up(): void | Promise<void> {
    this.addSql(`alter table "guest_case" add "guest_tried" boolean not null default false;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "guest_case" drop column "guest_tried";`);
  }

}
