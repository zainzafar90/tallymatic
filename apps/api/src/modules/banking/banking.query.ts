import { asc, desc, eq } from 'drizzle-orm';
import {
  accountSections,
  accounts,
  bankReconciliations,
  businessUnits,
  customers,
  organizations,
  postDatedCheques,
  suppliers,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { CURRENCY_BY_CODE, minorToNumber } from '@tezaccount/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { queryAccountBalancesMapTx, queryMaskedAccountBalancesMapTx } from '../ledger/accounts.query.js';
import { isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';
import { printableCheque } from './cheque-print.query.js';

export async function getBankingOverview(
  db: TezAccountDb,
  organizationId: string,
  actor?: CostActorContext
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [[org], acctRows, sectionRows, pdcRows, custRows, supRows, unitRows, recRows, hideCost] = await Promise.all([
        tx.select({ baseCurrency: organizations.baseCurrency }).from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        tx.select().from(accounts).orderBy(asc(accounts.code)),
        tx.select().from(accountSections).orderBy(asc(accountSections.code)),
        tx.select().from(postDatedCheques).orderBy(asc(postDatedCheques.depositDate), desc(postDatedCheques.createdAt)),
        tx.select().from(customers).orderBy(asc(customers.businessName)),
        tx.select().from(suppliers).orderBy(asc(suppliers.businessName)),
        tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)),
        tx.select({ bankAccountId: bankReconciliations.bankAccountId, statementDate: bankReconciliations.statementDate })
          .from(bankReconciliations)
          .orderBy(desc(bankReconciliations.statementDate)),
        actor
          ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
          : Promise.resolve(false),
      ]);
      const baseCurrency = (org?.baseCurrency ?? 'PKR').toUpperCase();
      const balanceMap = hideCost
        ? await queryMaskedAccountBalancesMapTx(tx, organizationId, new Map(acctRows.map((a) => [a.id, a.code])))
        : await queryAccountBalancesMapTx(tx, organizationId);
      const lastRecByBank = new Map<string, string>();

      for (const r of recRows) {
        if (!lastRecByBank.has(r.bankAccountId)) {
          lastRecByBank.set(r.bankAccountId, r.statementDate);
        }
      }

      const bankSectionId =
        sectionRows.find((s) => s.code === '2309')?.id ??
        sectionRows.find((s) => s.category === 'asset')?.id ??
        null;
      const usedCodes = new Set(acctRows.map((a) => a.code));
      let candidate = 230905;

      while (usedCodes.has(String(candidate)) || candidate === 230990) {
        candidate += 1;
      }

      const nextBankCode = String(candidate);
      const fxTotalsMap = new Map<string, { txn: bigint; base: bigint }>();
      const bankAccounts = acctRows
        .filter((a) => a.isBankOrCash && a.status === 'active')
        .map((a) => {
          const stat = balanceMap.get(a.id);
          const balanceMinor = stat?.balanceMinor ?? 0n;
          const balanceTxnMinor = stat?.balanceTxnMinor ?? balanceMinor;
          const ccy = a.currencyCode.toUpperCase();
          const digits = CURRENCY_BY_CODE.get(ccy)?.minorDigits ?? 2;

          if (ccy !== baseCurrency) {
            const prev = fxTotalsMap.get(ccy) ?? { txn: 0n, base: 0n };

            fxTotalsMap.set(ccy, { txn: prev.txn + balanceTxnMinor, base: prev.base + balanceMinor });
          }

          return {
            id: a.id,
            code: a.code,
            name: a.name,
            currencyCode: ccy,
            sectionId: a.sectionId,
            bankName: a.bankName ?? null,
            bankAccountNo: a.bankAccountNo ?? null,
            iban: a.iban ?? null,
            allowPaymentReceipt: a.allowPaymentReceipt,
            allowOverdraft: a.allowOverdraft,
            isSystemAccount: a.isSystemAccount,
            lastReconciledDate: lastRecByBank.get(a.id) ?? null,
            balanceTxnMinor: balanceTxnMinor.toString(),
            balanceTxn: minorToNumber(balanceTxnMinor, digits),
            balanceMinor: balanceMinor.toString(),
            balance: minorToNumber(balanceMinor),
          };
        });

      const bankById = new Map(acctRows.map((a) => [a.id, a]));
      const custById = new Map(custRows.map((c) => [c.id, c.businessName]));
      const supById = new Map(supRows.map((s) => [s.id, s.businessName]));
      const visiblePdcRows = hideCost ? pdcRows.filter((p) => p.direction === 'PDCR') : pdcRows;
      const pdcs = visiblePdcRows.map((pdc) => {
        const bank = bankById.get(pdc.bankAccountId);
        const partyName =
          pdc.partyType === 'customer'
            ? (custById.get(pdc.partyId) ?? 'Customer')
            : (supById.get(pdc.partyId) ?? 'Supplier');

        return {
          id: pdc.id, direction: pdc.direction, partyType: pdc.partyType, partyId: pdc.partyId, partyName,
          printable: printableCheque(pdc, bank, baseCurrency),
          bankAccountCode: bank?.code ?? '', bankAccountName: bank?.name ?? 'Bank',
          issuingBankName: pdc.issuingBankName, chequeNumber: pdc.chequeNumber, chequeDate: pdc.chequeDate,
          depositDate: pdc.depositDate, amountMinor: pdc.amountMinor.toString(), amount: minorToNumber(pdc.amountMinor),
          status: pdc.status, clearedSettlementId: pdc.clearedSettlementId,
        };
      });
      const totalCashMinor = bankAccounts.reduce((sum, acct) => sum + BigInt(acct.balanceMinor), 0n);
      const openPdcrMinor = pdcRows
        .filter((p) => p.direction === 'PDCR' && (p.status === 'received' || p.status === 'presented'))
        .reduce((sum, p) => sum + p.amountMinor, 0n);
      const openPdcpMinor = hideCost
        ? 0n
        : pdcRows
            .filter((p) => p.direction === 'PDCP' && (p.status === 'received' || p.status === 'presented'))
            .reduce((sum, p) => sum + p.amountMinor, 0n);

      return {
        today: todayIsoDate(),
        baseCurrency,
        bankSectionId,
        nextBankCode,
        summary: {
          totalCashAndBank: minorToNumber(totalCashMinor),
          openReceivablePdcs: minorToNumber(openPdcrMinor),
          openPayablePdcs: minorToNumber(openPdcpMinor),
          pendingPdcCount: visiblePdcRows.filter((p) => p.status === 'received' || p.status === 'presented').length,
          fxBalances: [...fxTotalsMap.entries()].map(([currencyCode, sums]) => {
            const digits = CURRENCY_BY_CODE.get(currencyCode)?.minorDigits ?? 2;

            return { currencyCode, totalTxn: minorToNumber(sums.txn, digits), totalBase: minorToNumber(sums.base) };
          }),
        },
        bankAccounts,
        pdcs,
        expenseAccounts: acctRows
          .filter((a) => (a.category === 'expense' || a.category === 'income') && !a.isControlAccount && a.status === 'active')
          .map((a) => ({ id: a.id, code: a.code, name: a.name, category: a.category })),
        defaults: {
          cashAccountCode: bankAccounts.find((b) => b.code === NOMINAL_CODES.CASH_ON_HAND)?.code ?? null,
          generalExpenseCode: acctRows.find((a) => a.code === NOMINAL_CODES.OPERATING_EXPENSE && a.status === 'active')?.code ?? null,
        },
        customers: custRows.map((c) => ({ id: c.id, name: c.businessName, linkedSupplierId: c.linkedSupplierId })),
        suppliers: hideCost ? [] : supRows.map((s) => ({ id: s.id, name: s.businessName, linkedCustomerId: s.linkedCustomerId })),
        businessUnits: unitRows.map((u) => ({ id: u.id, code: u.code, name: u.name })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
