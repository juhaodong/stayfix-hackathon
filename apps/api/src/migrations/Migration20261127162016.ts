import { Migration } from '@mikro-orm/migrations';

export class Migration20261127162016 extends Migration {

  override name = 'Migration20261127162016';

  override up(): void | Promise<void> {
    // each case gets its own short number ("C-142"); existing cases are numbered in the order they were opened.
    this.addSql(`create sequence if not exists "case_key_seq" start 100;`);
    this.addSql(`alter table "guest_case" add "key" varchar(255) null;`);
    // Numbered by row_number (the order is guaranteed), then the sequence continues after the last.
    this.addSql(`update "guest_case" g set "key" = 'C-' || (99 + n.k) from (select id, row_number() over (order by created_at, id) as k from "guest_case") n where g.id = n.id;`);
    this.addSql(`select setval('case_key_seq', 99 + greatest((select count(*) from "guest_case"), 1), (select count(*) from "guest_case") > 0);`);
    this.addSql(`alter table "guest_case" alter column "key" set not null;`);
    this.addSql(`alter table "guest_case" add constraint "guest_case_key_unique" unique ("key");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "guest_case" drop constraint "guest_case_key_unique";`);
    this.addSql(`alter table "guest_case" drop column "key";`);
    this.addSql(`drop sequence if exists "case_key_seq";`);
  }

}
