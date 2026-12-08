import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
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
import { buildSearchTextTokenSql, escapeLikeToken } from '../../infra/pagination.helper.js';
import { queryPartyStatementFromLedgerTx } from '../ledger/party-ledger.query.js';
import { mapOrgLetterhead } from '../pdf/pdf-core.helper.js';
import { loadStatementInvoiceItemsTx, type StatementLineItemDto } from './sales-statement-items.helper.js';

export async function listSalesReceiptsRegister(
  db: TallymaticDb,
  organizationId: string,
  opts?: { limit?: number; offset?: number; q?: string }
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
            sql`EXISTS (SELECT 1 FROM customers c WHERE c.id = ${salesReceipts.customerId} AND c.organization_id = ${organizationId} AND ${custTok ?? sql`TRUE`})`
          ) ?? sql`TRUE`
        );
      }

      const rcpWhere = and(...clauses);
      const rcpBaseQ = tx
        .select()
        .from(salesReceipts)
        .where(rcpWhere)
        .orderBy(desc(salesReceipts.receiptDate), desc(salesReceipts.createdAt), desc(salesReceipts.id));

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

export async function getCustomerStatement(
  db: TallymaticDb,
  organizationId: string,
  customerId: string,
  dateRange?: { fromDate?: string; toDate?: string; detailed?: boolean }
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
      const stmtJournalIds = dateRange?.detailed
        ? ledger.rows.filter((r) => r.docType === 'SI' || r.docType === 'SC').map((r) => r.journalId)
        : [];

      const [sliceRows, itemsByJournal] = await Promise.all([
        activeInvIds.length > 0
          ? tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'SI'), inArray(invoiceUnitSlices.documentId, activeInvIds)))
          : Promise.resolve([]),
        dateRange?.detailed
          ? loadStatementInvoiceItemsTx(tx, organizationId, customerId, stmtJournalIds)
          : Promise.resolve(new Map<string, StatementLineItemDto[]>()),
      ]);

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
        detailed: Boolean(dateRange?.detailed),
        customer: {
          id: cust.id, accountNumber: cust.accountNumber, name: cust.businessName,
          phone: cust.phone ?? '', creditLimit: minorToNumber(cust.creditLimitMinor), termDays: cust.termDays,
        },
        broughtForward: ledger.broughtForward,
        totalDebit: ledger.totalDebit,
        totalCredit: ledger.totalCredit,
        closingBalance: ledger.closingBalance,
        rows: ledger.rows.map((r) => ({
          ...r,
          items: dateRange?.detailed ? (itemsByJournal.get(r.journalId) ?? []) : undefined,
        })),
        openByUnit: [...openByUnitMap.entries()].map(([unitId, amt]) => ({
          unitId, unitName: unitById.get(unitId) ?? 'General', remaining: minorToNumber(amt),
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
