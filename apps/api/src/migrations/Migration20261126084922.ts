import { Migration } from '@mikro-orm/migrations';

export class Migration20261126084922 extends Migration {

  override name = 'Migration20261126084922';

  override up(): void | Promise<void> {
    this.addSql(`alter table "conversation" drop constraint "conversation_reservation_id_foreign";`);

    this.addSql(`alter table "guest_case" drop constraint "guest_case_reservation_id_foreign";`);

    this.addSql(`alter table "conversation" alter column "reservation_id" drop not null;`);
    this.addSql(`alter table "conversation" add constraint "conversation_reservation_id_foreign" foreign key ("reservation_id") references "reservation" ("id") on delete set null;`);

    this.addSql(`alter table "guest_case" add "origin" varchar(255) not null default 'guest', add "whole_building" boolean not null default false;`);
    this.addSql(`alter table "guest_case" alter column "reservation_id" drop not null;`);
    this.addSql(`alter table "guest_case" add constraint "guest_case_reservation_id_foreign" foreign key ("reservation_id") references "reservation" ("id") on delete set null;`);

    // every problem is a case. Tickets opened without one get a team case (and its
    // team-only conversation). Ids are derived from the ticket's, so the backfill is repeatable.
    // Old events keep saying caseId: null; the read side also looks events up by ticket.
    const unit = `case when t.scope->>'kind' = 'building' then t.scope->'unitIds'->>0 else t.scope->>'unitId' end`;
    const loose = `from "ticket" t where t."case_id" is null and (${unit}) is not null`;
    this.addSql(`insert into "conversation" ("id", "reservation_id", "channel", "mode", "assignee_id", "assignee_name", "members", "created_at")
      select 'conv_' || substr(md5(t."id" || ':conv'), 1, 16), null, 'app_chat', 'agent', null, null, '[]'::jsonb, t."created_at" ${loose};`);
    this.addSql(`insert into "guest_case" ("id", "conversation_id", "reservation_id", "unit_id", "origin", "whole_building", "case_type", "severity", "status", "summary", "guest_status", "created_at", "updated_at")
      select 'case_' || substr(md5(t."id" || ':case'), 1, 16), 'conv_' || substr(md5(t."id" || ':conv'), 1, 16), null, ${unit}, 'team', t.scope->>'kind' = 'building', 'other',
        case t."priority" when 'p1' then 'critical' when 'p2' then 'high' when 'p4' then 'low' else 'medium' end,
        case when t."status" in ('done', 'cancelled') then 'closed' when t."status" = 'todo' then 'escalated' else 'in_progress' end,
        t."title", null, t."created_at", t."updated_at" ${loose};`);
    this.addSql(`update "ticket" t set "case_id" = 'case_' || substr(md5(t."id" || ':case'), 1, 16)
      where t."case_id" is null and exists (select 1 from "guest_case" c where c."id" = 'case_' || substr(md5(t."id" || ':case'), 1, 16));`);
  }

  override down(): void | Promise<void> {
    // Team cases can't keep a null reservation below this version: their tickets go back to having no case.
    this.addSql(`update "ticket" set "case_id" = null where "case_id" in (select "id" from "guest_case" where "reservation_id" is null);`);
    this.addSql(`delete from "ticket_suggestion" where "case_id" in (select "id" from "guest_case" where "reservation_id" is null);`);
    this.addSql(`delete from "guest_case" where "reservation_id" is null;`);
    this.addSql(`delete from "attachment" where "conversation_id" in (select "id" from "conversation" where "reservation_id" is null);`);
    this.addSql(`delete from "message" where "conversation_id" in (select "id" from "conversation" where "reservation_id" is null);`);
    this.addSql(`delete from "conversation" where "reservation_id" is null;`);
    this.addSql(`alter table "conversation" drop constraint "conversation_reservation_id_foreign";`);

    this.addSql(`alter table "guest_case" drop constraint "guest_case_reservation_id_foreign";`);

    this.addSql(`alter table "conversation" alter column "reservation_id" set not null;`);
    this.addSql(`alter table "conversation" add constraint "conversation_reservation_id_foreign" foreign key ("reservation_id") references "reservation" ("id") on update no action on delete no action;`);

    this.addSql(`alter table "guest_case" drop column "origin", drop column "whole_building";`);
    this.addSql(`alter table "guest_case" alter column "reservation_id" set not null;`);
    this.addSql(`alter table "guest_case" add constraint "guest_case_reservation_id_foreign" foreign key ("reservation_id") references "reservation" ("id") on update no action on delete no action;`);
  }

}
