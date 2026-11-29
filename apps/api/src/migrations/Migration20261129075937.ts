import { Migration } from '@mikro-orm/migrations';

export class Migration20261129075937 extends Migration {

  override name = 'Migration20261129075937';

  override up(): void | Promise<void> {
    this.addSql(`alter table "city" add "fixie" jsonb null;`);

    this.addSql(`alter table "property" add "fixie" jsonb null;`);

    this.addSql(`alter table "building" add "fixie" jsonb null;`);

    this.addSql(`alter table "unit" add "fixie" jsonb null, add "devices" jsonb not null default '[]';`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "building" drop column "fixie";`);

    this.addSql(`alter table "city" drop column "fixie";`);

    this.addSql(`alter table "property" drop column "fixie";`);

    this.addSql(`alter table "unit" drop column "fixie", drop column "devices";`);
  }

}
