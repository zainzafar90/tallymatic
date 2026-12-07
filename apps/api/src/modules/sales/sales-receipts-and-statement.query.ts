import { and, desc, eq, inArray } from 'drizzle-orm';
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
import { queryPartyStatementFromLedgerTx } from '../ledger/party-ledger.query.js';
import { mapOrgLetterhead } from '../pdf/pdf-core.helper.js';

export async function listSalesReceiptsRegister(db: TallymaticDb, organizationId: string) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [rcpRows, allocRows, custRows, invRows, acctRows] = await Promise.all([
        tx.select().from(salesReceipts).where(eq(salesReceipts.organizationId, organizationId)).orderBy(desc(salesReceipts.receiptDate), desc(salesReceipts.createdAt)),
        tx.select().from(receiptUnitAllocations).where(and(eq(receiptUnitAllocations.organizationId, organizationId), eq(receiptUnitAllocations.settlementType, 'SR'))),
        tx.select().from(customers).where(eq(customers.organizationId, organizationId)),
        tx.select({ id: salesInvoices.id, invoiceNumber: salesInvoices.invoiceNumber }).from(salesInvoices).where(eq(salesInvoices.organizationId, organizationId)),
        tx.select({ id: accounts.id, code: accounts.code, name: accounts.name }).from(accounts).where(eq(accounts.organizationId, organizationId)),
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

      const activeReceipts = rcpRows.filter((r) => r.status !== 'voided');

      return {
        totalCollected: minorToNumber(activeReceipts.reduce((a, r) => a + r.cashAmountMinor, 0n)),
        totalWht: minorToNumber(activeReceipts.reduce((a, r) => a + r.whtAmountMinor, 0n)),
        receipts: rcpRows.map((r) => {
          const cust = custById.get(r.customerId);

          return {
            id: r.id, voucherNo: r.voucherNo, docType: r.docType, status: r.status, receiptDate: r.receiptDate,
            customerId: r.customerId, customerName: cust?.businessName ?? 'Customer',
            customerPhone: cust?.phone ?? '', customerAccountNo: cust?.accountNumber ?? '',
            bankName: bankById.get(r.bankAccountId) ?? 'Cash', paymentMode: r.paymentMode, allocationMode: r.allocationMode,
            cashAmount: minorToNumber(r.cashAmountMinor), whtAmount: minorToNumber(r.whtAmountMinor),
            totalSettled: minorToNumber(r.totalSettledMinor), unallocated: minorToNumber(r.unallocatedMinor),
            reference: r.reference ?? '', notes: r.notes ?? '', allocatedInvoices: invsByReceipt.get(r.id) ?? [],
          };
        }),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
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
      const [[org], [cust], invRows, unitRows, ledger] = await Promise.all([
        tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        tx.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId))).limit(1),
        tx.select({ id: salesInvoices.id, docType: salesInvoices.docType, status: salesInvoices.status }).from(salesInvoices).where(and(eq(salesInvoices.customerId, customerId), eq(salesInvoices.organizationId, organizationId))),
        tx.select({ id: businessUnits.id, name: businessUnits.name }).from(businessUnits).where(eq(businessUnits.organizationId, organizationId)),
        queryPartyStatementFromLedgerTx(tx, organizationId, 'customer', customerId, dateRange),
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

      return {
        org: mapOrgLetterhead(org),
        fromDate: dateRange?.fromDate ?? null,
        toDate: dateRange?.toDate ?? null,
        customer: {
          id: cust.id, accountNumber: cust.accountNumber, name: cust.businessName,
          phone: cust.phone ?? '', creditLimit: minorToNumber(cust.creditLimitMinor), termDays: cust.termDays,
        },
        ...ledger,
        openByUnit: [...openByUnitMap.entries()].map(([unitId, amt]) => ({
          unitId, unitName: unitById.get(unitId) ?? 'General', remaining: minorToNumber(amt),
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
