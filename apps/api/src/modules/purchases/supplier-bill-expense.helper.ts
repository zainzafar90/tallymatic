import { and, eq, inArray } from 'drizzle-orm';
import type { JournalLineInput } from '@tallymatic/accounting-core';
import { accounts, supplierBillExpenseLines, type TallymaticTx } from '@tallymatic/db';
import { mulBps, pctToBps, toMinor, type CreateSupplierBillInput } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

export interface PreparedBillExpenseLine {
  accountId: string;
  businessUnitId: string;
  description: string;
  amountMinor: bigint;
  taxMinor: bigint;
}

export async function prepareSupplierBillExpenseLinesTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    billNumber: string;
    expenseLines: NonNullable<CreateSupplierBillInput['expenseLines']>;
    fallbackUnitId: string;
    unitTotals: Map<string, bigint>;
    journalLines: JournalLineInput[];
  }
): Promise<{ preparedExpenses: PreparedBillExpenseLine[]; subtotalMinor: bigint; taxMinor: bigint }> {
  if (params.expenseLines.length === 0) {
    return { preparedExpenses: [], subtotalMinor: 0n, taxMinor: 0n };
  }

  const codes = [...new Set(params.expenseLines.map((e) => e.accountCode))];
  const acctRows = await tx
    .select()
    .from(accounts)
    .where(and(eq(accounts.organizationId, params.organizationId), inArray(accounts.code, codes)));
  const activeByCode = new Map(acctRows.filter((a) => a.status === 'active').map((a) => [a.code, a]));

  const preparedExpenses: PreparedBillExpenseLine[] = [];
  let subtotalMinor = 0n;
  let taxMinor = 0n;

  for (const exp of params.expenseLines) {
    const acct = activeByCode.get(exp.accountCode);

    if (!acct) {
      throw new DomainError(`Expense account not found or inactive: ${exp.accountCode}`, 400, 'INVALID_EXPENSE_ACCOUNT');
    }

    if (acct.isControlAccount || acct.isBankOrCash || acct.category !== 'expense') {
      throw new DomainError(
        `Account ${exp.accountCode} is not a postable expense account`,
        400,
        'NON_EXPENSE_ACCOUNT_FORBIDDEN'
      );
    }

    const amountMinor = toMinor(exp.amountMajor);
    const lineTax = exp.taxRatePct > 0 ? mulBps(amountMinor, pctToBps(exp.taxRatePct)) : 0n;
    const unitId = exp.businessUnitId ?? params.fallbackUnitId;

    subtotalMinor += amountMinor;
    taxMinor += lineTax;
    params.unitTotals.set(unitId, (params.unitTotals.get(unitId) ?? 0n) + amountMinor + lineTax);
    params.journalLines.push({
      accountCode: acct.code,
      description: `${params.billNumber} ${exp.description}`,
      debitBaseMinor: amountMinor,
      creditBaseMinor: 0n,
      businessUnitId: unitId,
    });

    if (lineTax > 0n) {
      params.journalLines.push({
        accountCode: NOMINAL_CODES.GST_CONTROL,
        description: `${params.billNumber} Expense Input Tax`,
        debitBaseMinor: lineTax,
        creditBaseMinor: 0n,
        businessUnitId: unitId,
      });
    }

    preparedExpenses.push({
      accountId: acct.id,
      businessUnitId: unitId,
      description: exp.description,
      amountMinor,
      taxMinor: lineTax,
    });
  }

  return { preparedExpenses, subtotalMinor, taxMinor };
}

export async function persistSupplierBillExpenseLinesTx(
  tx: TallymaticTx,
  params: { organizationId: string; billId: string; expenses: PreparedBillExpenseLine[] }
): Promise<void> {
  if (params.expenses.length === 0) {
    return;
  }

  await tx.insert(supplierBillExpenseLines).values(
    params.expenses.map((e) => ({
      organizationId: params.organizationId,
      billId: params.billId,
      accountId: e.accountId,
      businessUnitId: e.businessUnitId,
      description: e.description,
      amountMinor: e.amountMinor,
      taxMinor: e.taxMinor,
    }))
  );
}
