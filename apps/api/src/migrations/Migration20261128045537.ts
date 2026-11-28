import { Migration } from '@mikro-orm/migrations';

export class Migration20261128045537 extends Migration {

  override name = 'Migration20261128045537';

  override up(): void | Promise<void> {
    this.addSql(`alter table "conversation_member" drop constraint "conversation_member_staff_id_foreign";`);

    this.addSql(`alter table "conversation_member" add constraint "conversation_member_staff_id_foreign" foreign key ("staff_id") references "staff" ("id") on delete cascade;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "conversation_member" drop constraint "conversation_member_staff_id_foreign";`);

    this.addSql(`alter table "conversation_member" add constraint "conversation_member_staff_id_foreign" foreign key ("staff_id") references "staff" ("id") on update no action on delete set null;`);
  }

}
