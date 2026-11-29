import { Migration } from '@mikro-orm/migrations';

export class Migration20261128221848 extends Migration {

  override name = 'Migration20261128221848';

  override up(): void | Promise<void> {
    this.addSql(`alter table "reservation" alter column "total_price" type numeric(10,2) using ("total_price"::numeric(10,2));`);
    this.addSql(`alter table "reservation" alter column "total_paid" type numeric(10,2) using ("total_paid"::numeric(10,2));`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "reservation" alter column "total_price" type numeric(10,0) using ("total_price"::numeric(10,0));`);
    this.addSql(`alter table "reservation" alter column "total_paid" type numeric(10,0) using ("total_paid"::numeric(10,0));`);
  }

}
