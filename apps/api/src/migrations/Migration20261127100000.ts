import { Migration } from '@mikro-orm/migrations';

/**
 * nothing proposes a priority change any more. Pending ones written before are withdrawn
 * (`stale`, kept for history), once, here: reading a case changes nothing. No events for history rows.
 */
export class Migration20261127100000 extends Migration {

  override name = 'Migration20261127100000';

  override up(): void | Promise<void> {
    this.addSql(`update "ticket_suggestion" set "status" = 'stale', "resolved_by" = '{"type":"system"}'::jsonb, "resolved_at" = now() where "status" = 'pending' and "change"->>'kind' = 'priority';`);
  }

  override down(): void | Promise<void> {
    // History rows stay withdrawn.
  }

}
