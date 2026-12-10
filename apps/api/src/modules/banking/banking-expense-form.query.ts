import { asc } from 'drizzle-orm';
import { accounts, DEFAULT_COA_ACCOUNTS, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { NOMINAL_CODES, QUICK_EXPENSE_CODES } from '../ledger/nominal-codes.js';

interface ExpenseAccountDto {
  code: string;
  name: string;
  category: string;
}

function withQuickExpenseSeeds(existing: ExpenseAccountDto[], allCodes: Set<string>): ExpenseAccountDto[] {
  const seeds = DEFAULT_COA_ACCOUNTS.filter((seed) => QUICK_EXPENSE_CODES.includes(seed.code) && !allCodes.has(seed.code)).map(
    (seed) => ({ code: seed.code, name: seed.name, category: seed.category })
  );

  return [...existing, ...seeds].sort((a, b) => a.code.localeCompare(b.code));
}

export async function getExpenseFormLookup(db: TezAccountDb, organizationId: string) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const rows = await tx.select().from(accounts).orderBy(asc(accounts.code));
      const active = rows.filter((a) => a.status === 'active');
      const paymentAccounts = active
        .filter((a) => a.isBankOrCash && a.allowPaymentReceipt)
        .map((a) => ({ code: a.code, name: a.name }));
      const expenseAccounts = active
        .filter((a) => a.category === 'expense' && !a.isControlAccount)
        .map((a) => ({ code: a.code, name: a.name, category: a.category }));

      return {
        today: todayIsoDate(),
        paymentAccounts,
        expenseAccounts: withQuickExpenseSeeds(expenseAccounts, new Set(rows.map((a) => a.code))),
        defaults: {
          cashAccountCode: paymentAccounts.find((a) => a.code === NOMINAL_CODES.CASH_ON_HAND)?.code ?? null,
        },
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
