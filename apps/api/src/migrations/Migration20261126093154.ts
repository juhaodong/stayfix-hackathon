import { Migration } from '@mikro-orm/migrations';

export class Migration20261126093154 extends Migration {

  override name = 'Migration20261126093154';

  override up(): void | Promise<void> {
    this.addSql(`create table "playbook_proposal" ("id" varchar(255) not null, "key" varchar(255) not null, "kind" varchar(255) not null, "playbook_id" varchar(255) not null, "playbook_title" varchar(255) not null, "headline" text not null, "finding" text not null, "summary" text not null, "case_ids" jsonb not null, "draft" jsonb not null, "changes" jsonb not null, "basis" jsonb not null, "base_revision_id" varchar(255) null, "status" varchar(255) not null, "created_by" jsonb not null, "created_at" timestamptz not null, "decided_by" jsonb null, "decided_at" timestamptz null, primary key ("id"));`);
    this.addSql(`create index "playbook_proposal_key_index" on "playbook_proposal" ("key");`);
    this.addSql(`create index "playbook_proposal_playbook_id_index" on "playbook_proposal" ("playbook_id");`);
    this.addSql(`create index "playbook_proposal_status_index" on "playbook_proposal" ("status");`);

    this.addSql(`create table "playbook_revision" ("id" varchar(255) not null, "playbook_id" varchar(255) not null, "playbook" jsonb not null, "published_at" timestamptz not null, "published_by" jsonb not null, "proposal_id" varchar(255) null, primary key ("id"));`);
    this.addSql(`create index "playbook_revision_playbook_id_index" on "playbook_revision" ("playbook_id");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "playbook_proposal" cascade;`);
    this.addSql(`drop table if exists "playbook_revision" cascade;`);
  }

}
