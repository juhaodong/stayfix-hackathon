import { Migration } from '@mikro-orm/migrations';

export class Migration20261124130555 extends Migration {

  override name = 'Migration20261124130555';

  override up(): void | Promise<void> {
    this.addSql(`alter table "domain_event" add "conversation_id" varchar(255) null;`);
    this.addSql(`create index "domain_event_conversation_id_index" on "domain_event" ("conversation_id");`);

    this.addSql(`alter table "ticket" add "guest_facing" boolean not null default false;`);
    this.addSql(`create unique index ticket_case_step_unique on ticket (case_id, playbook_step) where playbook_step is not null;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop index "domain_event_conversation_id_index";`);
    this.addSql(`alter table "domain_event" drop column "conversation_id";`);

    this.addSql(`drop index "ticket_case_step_unique";`);
    this.addSql(`alter table "ticket" drop column "guest_facing";`);
  }

}
