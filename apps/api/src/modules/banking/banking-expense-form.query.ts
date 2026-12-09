import { asc } from 'drizzle-orm';
import { accounts, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

export async function getExpenseFormLookup(db: TallymaticDb, organizationId: string) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const rows = await tx.select().from(accounts).orderBy(asc(accounts.code));
      const active = rows.filter((a) => a.status === 'active');
      const paymentAccounts = active
        .filter((a) => a.isBankOrCash && a.allowPaymentReceipt)
        .map((a) => ({ code: a.code, name: a.name }));

      return {
        today: todayIsoDate(),
        paymentAccounts,
        expenseAccounts: active
          .filter((a) => a.category === 'expense' && !a.isControlAccount)
          .map((a) => ({ code: a.code, name: a.name, category: a.category })),
        defaults: {
          cashAccountCode: paymentAccounts.find((a) => a.code === NOMINAL_CODES.CASH_ON_HAND)?.code ?? null,
        },
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
