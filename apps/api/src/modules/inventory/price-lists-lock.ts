import { sql } from 'drizzle-orm';
import type { TezAccountTx } from '@tezaccount/db';

export async function lockPriceListsTx(tx: TezAccountTx, organizationId: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`price_lists:${organizationId}`}))`);
}
