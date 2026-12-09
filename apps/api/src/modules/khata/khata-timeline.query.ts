import { withTenantTx, type TallymaticDb } from '@tallymatic/db';
import { queryPartyStatementFromLedgerTx } from '../ledger/party-ledger.query.js';

/* Rows newest first; each balance is the balance after that row. */
export async function getKhataPartyTimeline(db: TallymaticDb, organizationId: string, customerId: string) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const statement = await queryPartyStatementFromLedgerTx(tx, organizationId, 'customer', customerId);

      return {
        closingBalance: statement.closingBalance,
        rows: [...statement.rows].reverse(),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
