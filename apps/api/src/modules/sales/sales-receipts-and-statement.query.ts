import { and, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm';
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
import { buildAllowlistedOrder, type SortDirection } from '../../infra/list-sort.helper.js';
import { buildSearchTextTokenSql, escapeLikeToken } from '../../infra/pagination.helper.js';
export { getCustomerStatement } from './customer-statement.query.js';

export async function listSalesReceiptsRegister(
  db: TezAccountDb,
  organizationId: string,
  opts?: {
    limit?: number;
    offset?: number;
    q?: string;
    paymentMode?: string;
    customerId?: string;
    dateFrom?: string;
    dateTo?: string;
    sortBy?: string;
    sortDir?: SortDirection;
  }
) {
  const limit = opts?.limit !== undefined ? Math.min(Math.max(opts.limit, 1), 500) : undefined;
  const offset = Math.max(opts?.offset ?? 0, 0);
  const q = (opts?.q ?? '').trim();

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const clauses = [eq(salesReceipts.organizationId, organizationId)];

      if (q) {
        const esc = `%${escapeLikeToken(q.toLowerCase())}%`;
        const custTok = buildSearchTextTokenSql(q, 'c.search_text');

        clauses.push(
          or(
            sql`LOWER(${salesReceipts.voucherNo}) LIKE ${esc} ESCAPE '\\'`,
            sql`LOWER(COALESCE(${salesReceipts.reference}, '')) LIKE ${esc} ESCAPE '\\'`,
            sql`LOWER(COALESCE(${salesReceipts.notes}, '')) LIKE ${esc} ESCAPE '\\'`,
            sql`EXISTS (SELECT 1 FROM customers c WHERE c.id = ${salesReceipts.customerId} AND c.organization_id = ${organizationId} AND ${custTok ?? sql`TRUE`})`
          ) ?? sql`TRUE`
        );
      }

      if (opts?.paymentMode && opts.paymentMode !== 'all') {
        clauses.push(eq(salesReceipts.paymentMode, opts.paymentMode));
      }

      if (opts?.customerId) {
        clauses.push(eq(salesReceipts.customerId, opts.customerId));
      }

      if (opts?.dateFrom) {
        clauses.push(gte(salesReceipts.receiptDate, opts.dateFrom));
      }

      if (opts?.dateTo) {
        clauses.push(lte(salesReceipts.receiptDate, opts.dateTo));
      }

      const rcpWhere = and(...clauses);
      const custNameSql = sql`(SELECT c.business_name FROM customers c WHERE c.id = ${salesReceipts.customerId} AND c.organization_id = ${organizationId})`;
      const rcpOrder = buildAllowlistedOrder({
        map: {
          date: salesReceipts.receiptDate, voucherNo: salesReceipts.voucherNo,
          cashAmount: salesReceipts.cashAmountMinor, totalSettled: salesReceipts.totalSettledMinor,
          paymentMode: salesReceipts.paymentMode, status: salesReceipts.status, customer: custNameSql,
        },
        sortBy: opts?.sortBy, sortDir: opts?.sortDir,
        fallback: [desc(salesReceipts.receiptDate), desc(salesReceipts.createdAt), desc(salesReceipts.id)],
        tieBreaker: salesReceipts.id,
      });
      const rcpBaseQ = tx.select().from(salesReceipts).where(rcpWhere).orderBy(...rcpOrder);

      const [rcpRows, [cntRow], [activeTotals], acctRows] = await Promise.all([
        limit !== undefined ? rcpBaseQ.limit(limit).offset(offset) : rcpBaseQ,
        tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(salesReceipts).where(rcpWhere),
        tx
          .select({
            cash: sql<string>`COALESCE(SUM(${salesReceipts.cashAmountMinor}), 0)::text`,
            wht: sql<string>`COALESCE(SUM(${salesReceipts.whtAmountMinor}), 0)::text`,
          })
          .from(salesReceipts)
          .where(and(eq(salesReceipts.organizationId, organizationId), sql`${salesReceipts.status} <> 'voided'`)),
        tx.select({ id: accounts.id, code: accounts.code, name: accounts.name }).from(accounts).where(eq(accounts.organizationId, organizationId)),
      ]);

      const pageRcpIds = rcpRows.map((r) => r.id);
      const pageCustIds = [...new Set(rcpRows.map((r) => r.customerId))];
      const [allocRows, custRows] = await Promise.all([
        pageRcpIds.length > 0
          ? tx
              .select()
              .from(receiptUnitAllocations)
              .where(
                and(
                  eq(receiptUnitAllocations.organizationId, organizationId),
                  eq(receiptUnitAllocations.settlementType, 'SR'),
                  inArray(receiptUnitAllocations.settlementId, pageRcpIds)
                )
              )
          : Promise.resolve([]),
        pageCustIds.length > 0
          ? tx.select().from(customers).where(and(eq(customers.organizationId, organizationId), inArray(customers.id, pageCustIds)))
          : Promise.resolve([]),
      ]);

      const allocDocIds = [...new Set(allocRows.map((a) => a.documentId))];
      const invRows = allocDocIds.length > 0
        ? await tx
            .select({ id: salesInvoices.id, invoiceNumber: salesInvoices.invoiceNumber })
            .from(salesInvoices)
            .where(and(eq(salesInvoices.organizationId, organizationId), inArray(salesInvoices.id, allocDocIds)))
        : [];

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
        totalReceipts: cntRow?.cnt ?? rcpRows.length,
        totalCollected: minorToNumber(BigInt(activeTotals?.cash ?? '0')),
        totalWht: minorToNumber(BigInt(activeTotals?.wht ?? '0')),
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
