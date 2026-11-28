import { Migration } from '@mikro-orm/migrations';

/** a private message's reader is a colleague (a `staff` row); their exchange goes with them. */
export class Migration20261128012113 extends Migration {

  override name = 'Migration20261128012113';

  override up(): void | Promise<void> {
    // A private exchange whose reader is no colleague row (the seed makes them) has nobody to read it.
    this.addSql(`delete from "message" where "private_to" is not null and "private_to" not in (select "id" from "staff");`);
    this.addSql(`alter table "message" add constraint "message_private_to_foreign" foreign key ("private_to") references "staff" ("id") on delete cascade;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "message" drop constraint "message_private_to_foreign";`);
  }

}
