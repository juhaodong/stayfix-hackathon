import { Migration } from '@mikro-orm/migrations';

export class Migration20261127105841 extends Migration {

  override name = 'Migration20261127105841';

  override up(): void | Promise<void> {
    this.addSql(`alter table "manager" add "refund_limit_eur" int not null default 100;`);

    this.addSql(`alter table "document" add "asked_by" jsonb null, add "asked_at" timestamptz null, add "waiting_for" jsonb null, add "lead_by" jsonb null, add "lead_note" text null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "document" drop column "asked_by", drop column "asked_at", drop column "waiting_for", drop column "lead_by", drop column "lead_note";`);

    this.addSql(`alter table "manager" drop column "refund_limit_eur";`);
  }

}
