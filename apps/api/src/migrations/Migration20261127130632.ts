import { Migration } from '@mikro-orm/migrations';

export class Migration20261127130632 extends Migration {

  override name = 'Migration20261127130632';

  override up(): void | Promise<void> {
    this.addSql(`alter table "message" add "personal_data" boolean not null default false;`);

    this.addSql(`alter table "guest_case" add "steps_handed_at" timestamptz null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "guest_case" drop column "steps_handed_at";`);

    this.addSql(`alter table "message" drop column "personal_data";`);
  }

}
