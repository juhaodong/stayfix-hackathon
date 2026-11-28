import { Migration } from '@mikro-orm/migrations';

export class Migration20261127113226 extends Migration {

  override name = 'Migration20261127113226';

  override up(): void | Promise<void> {
    this.addSql(`alter table "message" add "guest_text" text null, add "rule_line" boolean not null default false, add "as_written" boolean not null default false, add "chip" varchar(255) null;`);

    this.addSql(`alter table "guest_case" add "guest_status_as_written" boolean not null default false;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "guest_case" drop column "guest_status_as_written";`);

    this.addSql(`alter table "message" drop column "guest_text", drop column "rule_line", drop column "as_written", drop column "chip";`);
  }

}
