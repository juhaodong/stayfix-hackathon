import { Migration } from '@mikro-orm/migrations';

export class Migration20261128003534 extends Migration {

  override name = 'Migration20261128003534';

  override up(): void | Promise<void> {
    this.addSql(`alter table "ticket" drop column "assignee";`);
    this.addSql(`alter table "ticket" add "assignee_id" varchar(255) null;`);
    this.addSql(`alter table "ticket" add constraint "ticket_assignee_id_foreign" foreign key ("assignee_id") references "staff" ("id") on delete set null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "ticket" drop constraint "ticket_assignee_id_foreign";`);

    this.addSql(`alter table "ticket" drop column "assignee_id";`);
    this.addSql(`alter table "ticket" add "assignee" varchar(255) null;`);
  }

}
