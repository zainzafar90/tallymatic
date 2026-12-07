import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  accounts,
  businessUnits,
  customers,
  invoiceUnitSlices,
  organizations,
  receiptUnitAllocations,
  salesInvoices,
  salesReceipts,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { NotFoundError } from '../../infra/errors.js';
import { mapOrgLetterhead } from '../pdf/pdf-core.helper.js';

export async function listSalesReceiptsRegister(db: TallymaticDb, organizationId: string) {
  return withTenantTx(db, organizationId, async (tx) => {
    const [rcpRows, allocRows, custRows, invRows, acctRows] = await Promise.all([
      tx.select().from(salesReceipts).where(eq(salesReceipts.organizationId, organizationId)).orderBy(desc(salesReceipts.receiptDate), desc(salesReceipts.createdAt)),
      tx.select().from(receiptUnitAllocations).where(
        and(eq(receiptUnitAllocations.organizationId, organizationId), eq(receiptUnitAllocations.settlementType, 'SR')),
      ),
      tx.select().from(customers).where(eq(customers.organizationId, organizationId)),
      tx.select().from(salesInvoices).where(eq(salesInvoices.organizationId, organizationId)),
      tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)),
    ]);

    const custById = new Map(custRows.map((c) => [c.id, c]));
    const invNumById = new Map(invRows.map((i) => [i.id, i.invoiceNumber]));
    const bankById = new Map(acctRows.map((a) => [a.id, `${a.code} · ${a.name}`]));
    const invsByReceipt = new Map<string, string[]>();

    for (const alloc of allocRows) {
      const list = invsByReceipt.get(alloc.settlementId) ?? [];
      const num = invNumById.get(alloc.documentId) ?? 'SI';

      if (!list.includes(num)) {
        list.push(num);
      }

      invsByReceipt.set(alloc.settlementId, list);
    }

    return {
      totalCollected: minorToNumber(rcpRows.reduce((a, r) => a + r.cashAmountMinor, 0n)),
      totalWht: minorToNumber(rcpRows.reduce((a, r) => a + r.whtAmountMinor, 0n)),
      receipts: rcpRows.map((r) => {
        const cust = custById.get(r.customerId);

        return {
          id: r.id, voucherNo: r.voucherNo, docType: r.docType, receiptDate: r.receiptDate,
          customerId: r.customerId, customerName: cust?.businessName ?? 'Customer',
          customerPhone: cust?.phone ?? '', customerAccountNo: cust?.accountNumber ?? '',
          bankName: bankById.get(r.bankAccountId) ?? 'Cash', paymentMode: r.paymentMode, allocationMode: r.allocationMode,
          cashAmount: minorToNumber(r.cashAmountMinor), whtAmount: minorToNumber(r.whtAmountMinor),
          totalSettled: minorToNumber(r.totalSettledMinor), unallocated: minorToNumber(r.unallocatedMinor),
          reference: r.reference ?? '', notes: r.notes ?? '', allocatedInvoices: invsByReceipt.get(r.id) ?? [],
        };
      }),
    };
  });
}

export async function getCustomerStatement(
  db: TallymaticDb,
  organizationId: string,
  customerId: string,
  dateRange?: { fromDate?: string; toDate?: string }
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [[org], [cust], invRows, rcpRows, unitRows] = await Promise.all([
        tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        tx.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId))).limit(1),
        tx.select().from(salesInvoices).where(and(eq(salesInvoices.customerId, customerId), eq(salesInvoices.organizationId, organizationId))).orderBy(asc(salesInvoices.invoiceDate), asc(salesInvoices.createdAt)),
        tx.select().from(salesReceipts).where(and(eq(salesReceipts.customerId, customerId), eq(salesReceipts.organizationId, organizationId))).orderBy(asc(salesReceipts.receiptDate), asc(salesReceipts.createdAt)),
        tx.select({ id: businessUnits.id, name: businessUnits.name }).from(businessUnits).where(eq(businessUnits.organizationId, organizationId)),
      ]);

      if (!cust) {
        throw new NotFoundError('Customer not found');
      }

      const activeInvIds = invRows.filter((i) => i.docType === 'SI' && i.status !== 'voided' && i.status !== 'draft').map((i) => i.id);
      const sliceRows = activeInvIds.length > 0
        ? await tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'SI'), inArray(invoiceUnitSlices.documentId, activeInvIds)))
        : [];
      const unitById = new Map(unitRows.map((u) => [u.id, u.name]));
      const openByUnitMap = new Map<string, bigint>();

      for (const s of sliceRows) {
        if (s.remainingAmountMinor > 0n) {
          openByUnitMap.set(s.businessUnitId, (openByUnitMap.get(s.businessUnitId) ?? 0n) + s.remainingAmountMinor);
        }
      }

    interface RawTxn {
      date: string;
      sortKey: string;
      docType: string;
      details: string;
      reference: string;
      voucherNo: string;
      debitMinor: bigint;
      creditMinor: bigint;
    }

    const allTxns: RawTxn[] = [];

    for (const inv of invRows) {
      if (inv.status === 'voided' || inv.status === 'draft') {
        continue;
      }

      const isCredit = inv.docType === 'SC';

      allTxns.push({
        date: inv.invoiceDate,
        sortKey: `${inv.invoiceDate}|${inv.createdAt.toISOString()}|1`,
        docType: inv.docType,
        details: isCredit ? 'Sale Credit' : 'Sale Invoice',
        reference: inv.reference ?? '',
        voucherNo: inv.invoiceNumber,
        debitMinor: isCredit ? 0n : inv.totalMinor,
        creditMinor: isCredit ? inv.totalMinor : 0n,
      });
    }

    for (const rcp of rcpRows) {
      allTxns.push({
        date: rcp.receiptDate,
        sortKey: `${rcp.receiptDate}|${rcp.createdAt.toISOString()}|2`,
        docType: rcp.docType,
        details: rcp.whtAmountMinor > 0n ? 'Sale Receipt (incl. WHT)' : 'Sale Receipt',
        reference: rcp.reference ?? '',
        voucherNo: rcp.voucherNo,
        debitMinor: 0n,
        creditMinor: rcp.totalSettledMinor,
      });
    }

    allTxns.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

    let broughtForwardMinor = 0n;
    let runningMinor = 0n;
    let totalDebitMinor = 0n;
    let totalCreditMinor = 0n;
    const rows: Array<{
      date: string;
      docType: string;
      details: string;
      reference: string;
      voucherNo: string;
      debit: number;
      credit: number;
      balance: number;
    }> = [];

    for (const t of allTxns) {
      if (dateRange?.fromDate && t.date < dateRange.fromDate) {
        broughtForwardMinor += t.debitMinor - t.creditMinor;
        runningMinor = broughtForwardMinor;
        continue;
      }

      if (dateRange?.toDate && t.date > dateRange.toDate) {
        continue;
      }

      runningMinor += t.debitMinor - t.creditMinor;
      totalDebitMinor += t.debitMinor;
      totalCreditMinor += t.creditMinor;
      rows.push({
        date: t.date,
        docType: t.docType,
        details: t.details,
        reference: t.reference,
        voucherNo: t.voucherNo,
        debit: minorToNumber(t.debitMinor),
        credit: minorToNumber(t.creditMinor),
        balance: minorToNumber(runningMinor),
      });
    }

    return {
      org: mapOrgLetterhead(org),
      fromDate: dateRange?.fromDate ?? null,
      toDate: dateRange?.toDate ?? null,
      customer: {
        id: cust.id,
        accountNumber: cust.accountNumber,
        name: cust.businessName,
        phone: cust.phone ?? '',
        creditLimit: minorToNumber(cust.creditLimitMinor),
        termDays: cust.termDays,
      },
      broughtForward: minorToNumber(broughtForwardMinor),
      totalDebit: minorToNumber(totalDebitMinor),
      totalCredit: minorToNumber(totalCreditMinor),
      closingBalance: minorToNumber(runningMinor),
      openByUnit: [...openByUnitMap.entries()].map(([unitId, amt]) => ({
        unitId,
        unitName: unitById.get(unitId) ?? 'General',
        remaining: minorToNumber(amt),
      })),
      rows,
    };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
