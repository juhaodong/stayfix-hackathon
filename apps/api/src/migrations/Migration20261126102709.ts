import { Migration } from '@mikro-orm/migrations';

export class Migration20261126102709 extends Migration {

  override name = 'Migration20261126102709';

  override up(): void | Promise<void> {
    this.addSql(`alter table "team" add "people" jsonb null, add "lead_id" varchar(255) null, add "on_duty_id" varchar(255) null, add "about" text null, add "building_wide" boolean not null default false;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "team" drop column "people", drop column "lead_id", drop column "on_duty_id", drop column "about", drop column "building_wide";`);
  }

}
