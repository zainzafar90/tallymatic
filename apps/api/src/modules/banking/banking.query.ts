import { asc, desc, inArray } from 'drizzle-orm';
import {
  accounts,
  businessUnits,
  customers,
  journalEntries,
  journalLines,
  postDatedCheques,
  suppliers,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';

export async function getBankingOverview(db: TallymaticDb, organizationId: string) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [acctRows, entryRows, lineRows, pdcRows, custRows, supRows, unitRows] = await Promise.all([
        tx.select().from(accounts).orderBy(asc(accounts.code)),
        tx.select().from(journalEntries).where(inArray(journalEntries.status, ['posted', 'reversed'])),
        tx.select().from(journalLines),
        tx.select().from(postDatedCheques).orderBy(asc(postDatedCheques.depositDate), desc(postDatedCheques.createdAt)),
        tx.select().from(customers).orderBy(asc(customers.businessName)),
        tx.select().from(suppliers).orderBy(asc(suppliers.businessName)),
        tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)),
      ]);

    const postedIds = new Set(entryRows.map((e) => e.id));
    const netByAccountId = new Map<string, bigint>();

    for (const line of lineRows) {
      if (!postedIds.has(line.journalEntryId)) {
        continue;
      }

      const prev = netByAccountId.get(line.accountId) ?? 0n;

      netByAccountId.set(line.accountId, prev + line.debitBaseMinor - line.creditBaseMinor);
    }

    const bankAccounts = acctRows
      .filter((a) => a.isBankOrCash && a.status === 'active')
      .map((a) => {
        const balanceMinor = netByAccountId.get(a.id) ?? 0n;

        return {
          id: a.id,
          code: a.code,
          name: a.name,
          allowPaymentReceipt: a.allowPaymentReceipt,
          balanceMinor: balanceMinor.toString(),
          balance: minorToNumber(balanceMinor),
        };
      });

    const bankById = new Map(acctRows.map((a) => [a.id, a]));
    const custById = new Map(custRows.map((c) => [c.id, c.businessName]));
    const supById = new Map(supRows.map((s) => [s.id, s.businessName]));

    const pdcs = pdcRows.map((pdc) => {
      const bank = bankById.get(pdc.bankAccountId);
      const partyName =
        pdc.partyType === 'customer'
          ? (custById.get(pdc.partyId) ?? 'Customer')
          : (supById.get(pdc.partyId) ?? 'Supplier');

      return {
        id: pdc.id,
        direction: pdc.direction,
        partyType: pdc.partyType,
        partyId: pdc.partyId,
        partyName,
        bankAccountCode: bank?.code ?? '',
        bankAccountName: bank?.name ?? 'Bank',
        issuingBankName: pdc.issuingBankName,
        chequeNumber: pdc.chequeNumber,
        chequeDate: pdc.chequeDate,
        depositDate: pdc.depositDate,
        amountMinor: pdc.amountMinor.toString(),
        amount: minorToNumber(pdc.amountMinor),
        status: pdc.status,
        clearedSettlementId: pdc.clearedSettlementId,
      };
    });

    const totalCashMinor = bankAccounts.reduce((sum, acct) => sum + BigInt(acct.balanceMinor), 0n);
    const openPdcrMinor = pdcRows
      .filter((p) => p.direction === 'PDCR' && (p.status === 'received' || p.status === 'presented'))
      .reduce((sum, p) => sum + p.amountMinor, 0n);
    const openPdcpMinor = pdcRows
      .filter((p) => p.direction === 'PDCP' && (p.status === 'received' || p.status === 'presented'))
      .reduce((sum, p) => sum + p.amountMinor, 0n);

    return {
      today: todayIsoDate(),
      summary: {
        totalCashAndBank: minorToNumber(totalCashMinor),
        openReceivablePdcs: minorToNumber(openPdcrMinor),
        openPayablePdcs: minorToNumber(openPdcpMinor),
        pendingPdcCount: pdcRows.filter((p) => p.status === 'received' || p.status === 'presented').length,
      },
      bankAccounts,
      pdcs,
      expenseAccounts: acctRows
        .filter((a) => (a.category === 'expense' || a.category === 'income') && !a.isControlAccount && a.status === 'active')
        .map((a) => ({ id: a.id, code: a.code, name: a.name, category: a.category })),
      customers: custRows.map((c) => ({ id: c.id, name: c.businessName, linkedSupplierId: c.linkedSupplierId })),
      suppliers: supRows.map((s) => ({ id: s.id, name: s.businessName, linkedCustomerId: s.linkedCustomerId })),
      businessUnits: unitRows.map((u) => ({ id: u.id, code: u.code, name: u.name })),
    };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
