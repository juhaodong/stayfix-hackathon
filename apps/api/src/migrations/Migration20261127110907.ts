import { Migration } from '@mikro-orm/migrations';

export class Migration20261127110907 extends Migration {

  override name = 'Migration20261127110907';

  override up(): void | Promise<void> {
    this.addSql(`alter table "building" add "country" varchar(255) not null default 'DE', add "gas_emergency_line" varchar(255) null;`);
    // Buildings that exist already: the country from the city. New ones carry it from the data.
    this.addSql(`update "building" set "country" = 'AT' where "city" = 'Vienna';`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "building" drop column "country", drop column "gas_emergency_line";`);
  }

}
