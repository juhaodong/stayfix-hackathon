import { Migration } from '@mikro-orm/migrations';

/** Ticket keys: SF-100, SF-101, … */
export class Migration20261124124831 extends Migration {

  override name = 'Migration20261124124831';

  override up(): void | Promise<void> {
    this.addSql(`create sequence if not exists "ticket_key_seq" start 100;`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop sequence if exists "ticket_key_seq";`);
  }

}
