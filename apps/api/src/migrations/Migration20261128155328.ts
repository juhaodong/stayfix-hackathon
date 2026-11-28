import { Migration } from '@mikro-orm/migrations';

export class Migration20261128155328 extends Migration {

  override name = 'Migration20261128155328';

  override up(): void | Promise<void> {
    this.addSql(`alter table "ticket" add "hold" jsonb null, add "held_from" varchar(255) null, add "visit_ended_at" timestamptz null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "ticket" drop column "hold", drop column "held_from", drop column "visit_ended_at";`);
  }

}
