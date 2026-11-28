import { Migration } from '@mikro-orm/migrations';

export class Migration20261127142044 extends Migration {

  override name = 'Migration20261127142044';

  override up(): void | Promise<void> {
    this.addSql(`alter table "translation" add "refused" boolean not null default false;`);

    this.addSql(`alter table "message" drop column "personal_data";`);
    this.addSql(`alter table "message" add "filled_values" jsonb null;`);

    this.addSql(`alter table "guest_case" add "guest_status_values" jsonb null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "guest_case" drop column "guest_status_values";`);

    this.addSql(`alter table "message" drop column "filled_values";`);
    this.addSql(`alter table "message" add "personal_data" bool not null default false;`);

    this.addSql(`alter table "translation" drop column "refused";`);
  }

}
