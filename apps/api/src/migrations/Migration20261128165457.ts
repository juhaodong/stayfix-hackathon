import { Migration } from '@mikro-orm/migrations';

export class Migration20261128165457 extends Migration {

  override name = 'Migration20261128165457';

  override up(): void | Promise<void> {
    this.addSql(`alter table "ticket" add "parent_id" varchar(255) null, add "blocks_parent" boolean not null default false;`);
    this.addSql(`create index "ticket_parent_id_index" on "ticket" ("parent_id");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop index "ticket_parent_id_index";`);
    this.addSql(`alter table "ticket" drop column "parent_id", drop column "blocks_parent";`);
  }

}
