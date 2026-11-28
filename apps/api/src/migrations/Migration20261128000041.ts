import { Migration } from '@mikro-orm/migrations';

/**
 * `message.audience` replaces `internal`, `message.sources`, and one generic `attachment`
 * (an owner kind and id instead of a conversation). Fresh databases are reseeded, but a database
 * that already holds messages must never turn a team note into a guest line: `audience` is filled from
 * `private_to` and `internal` before `internal` goes, and each photo keeps its message as owner.
 */
export class Migration20261128000041 extends Migration {

  override name = 'Migration20261128000041';

  override up(): void | Promise<void> {
    this.addSql(`alter table "message" add "audience" varchar(255) not null default 'everyone', add "sources" jsonb null;`);
    this.addSql(`update "message" set "audience" = case when "private_to" is not null then 'private' when "internal" then 'team' else 'everyone' end;`);
    this.addSql(`alter table "message" drop column "internal";`);

    this.addSql(`alter table "attachment" add "owner_kind" varchar(255) null, add "owner_id" varchar(255) null, add "sha256" varchar(255) null;`);
    this.addSql(`update "attachment" a set "owner_kind" = 'message', "owner_id" = m."id" from "message" m, jsonb_array_elements(coalesce(m."attachments"::jsonb, '[]'::jsonb)) x where x->>'id' = a."id";`);
    this.addSql(`update "attachment" set "sha256" = encode(sha256("data"), 'hex');`);
    this.addSql(`delete from "attachment" where "owner_id" is null;`);
    this.addSql(`alter table "attachment" alter column "owner_kind" set not null, alter column "owner_id" set not null, alter column "sha256" set not null;`);
    this.addSql(`alter table "attachment" drop constraint "attachment_conversation_id_foreign";`);
    this.addSql(`alter table "attachment" drop column "conversation_id";`);
    this.addSql(`create index "attachment_owner_index" on "attachment" ("owner_kind", "owner_id");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop index "attachment_owner_index";`);
    this.addSql(`alter table "attachment" add "conversation_id" varchar(255) null;`);
    this.addSql(`update "attachment" a set "conversation_id" = m."conversation_id" from "message" m where a."owner_kind" = 'message' and m."id" = a."owner_id";`);
    this.addSql(`delete from "attachment" where "conversation_id" is null;`);
    this.addSql(`alter table "attachment" alter column "conversation_id" set not null;`);
    this.addSql(`alter table "attachment" add constraint "attachment_conversation_id_foreign" foreign key ("conversation_id") references "conversation" ("id") on update no action on delete no action;`);
    this.addSql(`alter table "attachment" drop column "owner_kind", drop column "owner_id", drop column "sha256";`);

    this.addSql(`alter table "message" add "internal" bool not null default false;`);
    this.addSql(`update "message" set "internal" = "audience" <> 'everyone';`);
    this.addSql(`alter table "message" drop column "audience", drop column "sources";`);
  }

}
