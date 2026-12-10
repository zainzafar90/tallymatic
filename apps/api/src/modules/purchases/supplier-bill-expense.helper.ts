import { and, eq, inArray } from 'drizzle-orm';
import { convertTxnToBaseMinor, type JournalLineInput } from '@tezaccount/accounting-core';
import { accounts, supplierBillExpenseLines, type TezAccountTx } from '@tezaccount/db';
import { mulBps, pctToBps, toMinor, type CreateSupplierBillInput } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import type { PendingBillFixedAsset } from '../fixed-assets/bill-asset-persist.helper.js';
import type { ResolvedDocumentFx } from '../fx/fx-context.helper.js';
import { ensureDefaultCoaAccountsTx } from '../ledger/ensure-extended-coa.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

const FORBIDDEN_ASSET_CODES = new Set<string>([
  NOMINAL_CODES.STOCK,
  NOMINAL_CODES.QUARANTINE_STOCK,
  NOMINAL_CODES.WIP_INVENTORY,
  NOMINAL_CODES.ACCUMULATED_DEPRECIATION,
]);

export interface PreparedBillExpenseLine {
  accountId: string;
  businessUnitId: string;
  lineRole: string;
  shipmentRef: string | null;
  description: string;
  amountTxnMinor: bigint;
  taxTxnMinor: bigint;
  amountMinor: bigint;
  taxMinor: bigint;
}

export async function prepareSupplierBillExpenseLinesTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    billNumber: string;
    shipmentRef?: string | null;
    fx: ResolvedDocumentFx;
    expenseLines: NonNullable<CreateSupplierBillInput['expenseLines']>;
    fallbackUnitId: string;
    unitTotalsTxn: Map<string, bigint>;
    unitTotalsBase: Map<string, bigint>;
    journalLines: JournalLineInput[];
  }
): Promise<{
  preparedExpenses: PreparedBillExpenseLine[];
  pendingAssets: PendingBillFixedAsset[];
  subtotalTxnMinor: bigint;
  taxTxnMinor: bigint;
  subtotalMinor: bigint;
  taxMinor: bigint;
}> {
  if (params.expenseLines.length === 0) {
    return { preparedExpenses: [], pendingAssets: [], subtotalTxnMinor: 0n, taxTxnMinor: 0n, subtotalMinor: 0n, taxMinor: 0n };
  }

  const hasClearing = params.expenseLines.some((e) => e.lineRole === 'landed_cost_clearing');

  if (hasClearing) {
    await ensureDefaultCoaAccountsTx(tx, params.organizationId, [NOMINAL_CODES.LANDED_COST_CLEARING]);
  }

  const codes = [...new Set(params.expenseLines.map((e) => e.accountCode ?? NOMINAL_CODES.LANDED_COST_CLEARING))];
  const acctRows = await tx
    .select()
    .from(accounts)
    .where(and(eq(accounts.organizationId, params.organizationId), inArray(accounts.code, codes)));
  const activeByCode = new Map(acctRows.filter((a) => a.status === 'active').map((a) => [a.code, a]));
  const preparedExpenses: PreparedBillExpenseLine[] = [];
  const pendingAssets: PendingBillFixedAsset[] = [];
  let subtotalTxnMinor = 0n;
  let taxTxnMinor = 0n;
  let subtotalMinor = 0n;
  let taxMinor = 0n;

  for (const exp of params.expenseLines) {
    const role = exp.lineRole ?? 'expense';
    const resolvedCode = exp.accountCode ?? (role === 'landed_cost_clearing' ? NOMINAL_CODES.LANDED_COST_CLEARING : '');
    const acct = activeByCode.get(resolvedCode);

    if (!acct) {
      throw new DomainError(`Bill line account not found or inactive: ${resolvedCode}`, 400, 'INVALID_EXPENSE_ACCOUNT');
    }

    if (role === 'landed_cost_clearing') {
      if (acct.code !== NOMINAL_CODES.LANDED_COST_CLEARING) {
        throw new DomainError(
          `Landed cost clearing line must use ${NOMINAL_CODES.LANDED_COST_CLEARING}`,
          400,
          'INVALID_LANDED_COST_CLEARING_ACCOUNT'
        );
      }
    } else if (role === 'fixed_asset') {
      if (acct.isControlAccount || acct.isBankOrCash || acct.category !== 'asset' || FORBIDDEN_ASSET_CODES.has(acct.code)) {
        throw new DomainError(`Account ${exp.accountCode} is not a postable fixed asset account`, 400, 'INVALID_ASSET_ACCOUNTS');
      }

      if (!exp.assetMeta) {
        throw new DomainError(`Fixed asset line (${exp.accountCode}) requires assetMeta`, 400, 'MISSING_ASSET_META');
      }
    } else if (acct.isControlAccount || acct.isBankOrCash || acct.category !== 'expense') {
      throw new DomainError(
        `Account ${exp.accountCode} is not a postable expense account`,
        400,
        'NON_EXPENSE_ACCOUNT_FORBIDDEN'
      );
    }

    const amountTxnMinor = toMinor(exp.amountMajor, params.fx.foreignDigits);
    const lineTaxTxn = exp.taxRatePct > 0 ? mulBps(amountTxnMinor, pctToBps(exp.taxRatePct)) : 0n;
    const amountBaseMinor = params.fx.isForeign
      ? convertTxnToBaseMinor(amountTxnMinor, params.fx.rateStr, params.fx.foreignDigits, params.fx.baseDigits)
      : amountTxnMinor;
    const lineTaxBase = params.fx.isForeign
      ? convertTxnToBaseMinor(lineTaxTxn, params.fx.rateStr, params.fx.foreignDigits, params.fx.baseDigits)
      : lineTaxTxn;
    const unitId = exp.businessUnitId ?? params.fallbackUnitId;

    subtotalTxnMinor += amountTxnMinor;
    taxTxnMinor += lineTaxTxn;
    subtotalMinor += amountBaseMinor;
    taxMinor += lineTaxBase;
    params.unitTotalsTxn.set(unitId, (params.unitTotalsTxn.get(unitId) ?? 0n) + amountTxnMinor + lineTaxTxn);
    params.unitTotalsBase.set(unitId, (params.unitTotalsBase.get(unitId) ?? 0n) + amountBaseMinor + lineTaxBase);
    params.journalLines.push({
      accountCode: acct.code,
      description: `${params.billNumber} ${exp.description}`,
      currencyCode: params.fx.baseCurrency,
      debitBaseMinor: amountBaseMinor,
      creditBaseMinor: 0n,
      businessUnitId: unitId,
    });

    if (lineTaxBase > 0n) {
      params.journalLines.push({
        accountCode: NOMINAL_CODES.GST_CONTROL,
        description: `${params.billNumber} Expense Input Tax`,
        currencyCode: params.fx.baseCurrency,
        debitBaseMinor: lineTaxBase,
        creditBaseMinor: 0n,
        businessUnitId: unitId,
      });
    }

    if (role === 'fixed_asset' && exp.assetMeta) {
      pendingAssets.push({
        assetAccountCode: acct.code,
        description: exp.description,
        businessUnitId: unitId,
        costBaseMinor: amountBaseMinor,
        assetMeta: exp.assetMeta,
      });
    }

    preparedExpenses.push({
      accountId: acct.id,
      businessUnitId: unitId,
      lineRole: role,
      shipmentRef: exp.shipmentRef ?? params.shipmentRef ?? null,
      description: exp.description,
      amountTxnMinor,
      taxTxnMinor: lineTaxTxn,
      amountMinor: amountBaseMinor,
      taxMinor: lineTaxBase,
    });
  }

  return { preparedExpenses, pendingAssets, subtotalTxnMinor, taxTxnMinor, subtotalMinor, taxMinor };
}

export async function persistSupplierBillExpenseLinesTx(
  tx: TezAccountTx,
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
      lineRole: e.lineRole,
      shipmentRef: e.shipmentRef,
      description: e.description,
      amountTxnMinor: e.amountTxnMinor,
      taxTxnMinor: e.taxTxnMinor,
      amountMinor: e.amountMinor,
      taxMinor: e.taxMinor,
    }))
  );
}
