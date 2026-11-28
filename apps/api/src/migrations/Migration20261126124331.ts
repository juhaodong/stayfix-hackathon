import { Migration } from '@mikro-orm/migrations';

export class Migration20261126124331 extends Migration {

  override name = 'Migration20261126124331';

  override up(): void | Promise<void> {
    this.addSql(`alter table "document" add "waiting_since" timestamptz null;`);
    // Papers that already wait when this ships: they have waited since they were written.
    this.addSql(`update "document" set "waiting_since" = "created_at" where "status" = 'needs_ok' or ("status" = 'draft' and "kind" in ('incident_report', 'apartment_change', 'compensation'));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "document" drop column "waiting_since";`);
  }

}
