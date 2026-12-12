import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  accounts,
  customers,
  receiptUnitAllocations,
  salesInvoices,
  salesReceipts,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { buildSalesReceiptsWhere, salesDocumentOrder, type SalesReceiptFilterOpts } from './sales-register-filter.helper.js';
export { getCustomerStatement } from './customer-statement.query.js';

export async function listSalesReceiptsRegister(
  db: TezAccountDb,
  organizationId: string,
  opts?: SalesReceiptFilterOpts & { limit?: number; offset?: number }
) {
  const limit = opts?.limit !== undefined ? Math.min(Math.max(opts.limit, 1), 500) : undefined;
  const offset = Math.max(opts?.offset ?? 0, 0);

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const where = buildSalesReceiptsWhere(organizationId, opts);
      const order = salesDocumentOrder('receipts', opts?.sortBy, opts?.sortDir);
      const page = tx.select({
        receipt: salesReceipts,
        customerName: customers.businessName,
        customerPhone: customers.phone,
        customerAccountNo: customers.accountNumber,
      }).from(salesReceipts).innerJoin(customers, and(
        eq(customers.organizationId, organizationId), eq(customers.id, salesReceipts.customerId)
      )).where(where).orderBy(...order);
      const [rcpRows, [totals], acctRows] = await Promise.all([
        limit !== undefined ? page.limit(limit).offset(offset) : page,
        tx.select({
          count: sql<number>`COUNT(*)::int`,
          cash: sql<string>`COALESCE(SUM(${salesReceipts.cashAmountMinor}) FILTER (WHERE ${salesReceipts.status} <> 'voided'), 0)::text`,
          wht: sql<string>`COALESCE(SUM(${salesReceipts.whtAmountMinor}) FILTER (WHERE ${salesReceipts.status} <> 'voided'), 0)::text`,
        }).from(salesReceipts).where(where),
        tx.select({ id: accounts.id, code: accounts.code, name: accounts.name }).from(accounts)
          .where(and(
            eq(accounts.organizationId, organizationId),
            inArray(accounts.id, tx.select({ id: salesReceipts.bankAccountId }).from(salesReceipts)
              .where(eq(salesReceipts.organizationId, organizationId)))
          )).orderBy(asc(accounts.code)),
      ]);
      const pageRcpIds = rcpRows.map(({ receipt }) => receipt.id);
      const allocRows = pageRcpIds.length > 0
        ? await tx.select({
            settlementId: receiptUnitAllocations.settlementId, invoiceNumber: salesInvoices.invoiceNumber,
          }).from(receiptUnitAllocations).innerJoin(salesInvoices, and(
            eq(salesInvoices.organizationId, organizationId), eq(salesInvoices.id, receiptUnitAllocations.documentId)
          )).where(and(
            eq(receiptUnitAllocations.organizationId, organizationId),
            eq(receiptUnitAllocations.settlementType, 'SR'),
            inArray(receiptUnitAllocations.settlementId, pageRcpIds)
          ))
        : [];

      const bankById = new Map(acctRows.map((a) => [a.id, `${a.code} · ${a.name}`]));
      const invsByReceipt = new Map<string, string[]>();

      for (const alloc of allocRows) {
        const list = invsByReceipt.get(alloc.settlementId) ?? [];
        const num = alloc.invoiceNumber;

        if (!list.includes(num)) {
          list.push(num);
        }

        invsByReceipt.set(alloc.settlementId, list);
      }

      return {
        bankAccounts: acctRows,
        totalReceipts: totals?.count ?? rcpRows.length,
        totalCollected: minorToNumber(BigInt(totals?.cash ?? '0')),
        totalWht: minorToNumber(BigInt(totals?.wht ?? '0')),
        receipts: rcpRows.map(({ receipt: r, customerName, customerPhone, customerAccountNo }) => ({
          id: r.id, voucherNo: r.voucherNo, docType: r.docType, status: r.status, receiptDate: r.receiptDate,
          customerId: r.customerId, customerName,
          customerPhone: customerPhone ?? '', customerAccountNo,
          bankName: bankById.get(r.bankAccountId) ?? 'Cash', paymentMode: r.paymentMode, allocationMode: r.allocationMode,
          cashAmount: minorToNumber(r.cashAmountMinor), whtAmount: minorToNumber(r.whtAmountMinor),
          totalSettled: minorToNumber(r.totalSettledMinor), unallocated: minorToNumber(r.unallocatedMinor),
          reference: r.reference ?? '', notes: r.notes ?? '', allocatedInvoices: invsByReceipt.get(r.id) ?? [],
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
