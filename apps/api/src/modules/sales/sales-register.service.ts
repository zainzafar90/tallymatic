import { and, asc, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm';
import {
  accounts, businessUnits, customers, employees, invoiceUnitSlices,
  products, salesInvoiceLines, salesInvoices, stockLots,
  withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { buildSearchTextTokenSql, escapeLikeToken } from '../../infra/pagination.helper.js';
import { hasActorPermission, resolveTenantDefaultsTx, todayIsoDate } from '../../infra/tenant-context.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';
import { loadSalesCreditSummariesTx } from './sales-register-credit-summary.helper.js';
export { batchCreateInvoices } from './batch-invoice.service.js';
export { getSalesInvoiceDetail } from './sales-invoice-detail.query.js';

export interface SalesRegisterQueryOptions {
  limit?: number;
  offset?: number;
  q?: string;
  slim?: boolean;
  docType?: 'SI' | 'SC';
  statusFilter?: 'all' | 'open' | 'paid';
  customerId?: string;
  customerIds?: string[];
  dateFrom?: string;
  dateTo?: string;
}

function calcDaysPastDue(todayIso: string, dueDate: string, docType: string, status: string, balanceDueMinor: bigint): number | null {
  if (docType !== 'SI' || status === 'voided' || balanceDueMinor <= 0n || !dueDate) {
    return null;
  }

  const diff = Math.floor((Date.parse(`${todayIso}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000);

  return diff >= 0 ? diff : null;
}

export async function listSalesInvoicesRegister(
  db: TezAccountDb,
  organizationId: string,
  opts?: SalesRegisterQueryOptions,
  actor?: { isOrgAdmin?: boolean; permissions?: Record<string, string[]> }
) {
  const canSi = hasActorPermission(actor, 'sales_invoices', 'view');
  const canSc = hasActorPermission(actor, 'sales_credits', 'view');
  const allowedDocTypes: Array<'SI' | 'SC'> = [...(canSi ? ['SI' as const] : []), ...(canSc ? ['SC' as const] : [])];
  const hasFilter = Boolean(opts?.q?.trim() || opts?.docType || opts?.customerId || opts?.customerIds || opts?.dateFrom || opts?.dateTo || (opts?.statusFilter && opts.statusFilter !== 'all'));
  const isPaginated = opts?.limit !== undefined || opts?.slim === true || hasFilter;
  const limit = opts?.limit !== undefined ? Math.min(Math.max(opts.limit, 1), 500) : undefined;
  const offset = Math.max(opts?.offset ?? 0, 0);
  const q = (opts?.q ?? '').trim();
  const slim = Boolean(opts?.slim);
  const todayIso = todayIsoDate();

  return withTenantTx(db, organizationId, async (tx) => {
    const defaults = await resolveTenantDefaultsTx(tx, organizationId);
    const invClauses = [eq(salesInvoices.organizationId, organizationId)];

    if (allowedDocTypes.length === 0) {
      invClauses.push(sql`FALSE`);
    } else if (allowedDocTypes.length === 1) {
      invClauses.push(eq(salesInvoices.docType, allowedDocTypes[0] ?? 'SI'));
    }

    if (q) {
      const esc = `%${escapeLikeToken(q.toLowerCase())}%`;
      const custTok = buildSearchTextTokenSql(q, 'c.search_text');

      invClauses.push(
        or(
          sql`LOWER(${salesInvoices.invoiceNumber}) LIKE ${esc} ESCAPE '\\'`,
          sql`LOWER(COALESCE(${salesInvoices.reference}, '')) LIKE ${esc} ESCAPE '\\'`,
          sql`EXISTS (SELECT 1 FROM customers c WHERE c.id = ${salesInvoices.customerId} AND c.organization_id = ${organizationId} AND ${custTok ?? sql`TRUE`})`
        ) ?? sql`TRUE`
      );
    }

    if (opts?.docType) {
      invClauses.push(eq(salesInvoices.docType, opts.docType));
    }

    if (opts?.customerId) {
      invClauses.push(eq(salesInvoices.customerId, opts.customerId));
    }

    if (opts?.customerIds && opts.customerIds.length > 0) {
      invClauses.push(inArray(salesInvoices.customerId, opts.customerIds));
    }

    if (opts?.dateFrom) {
      invClauses.push(gte(salesInvoices.invoiceDate, opts.dateFrom));
    }

    if (opts?.dateTo) {
      invClauses.push(lte(salesInvoices.invoiceDate, opts.dateTo));
    }

    if (opts?.statusFilter === 'open') {
      invClauses.push(sql`${salesInvoices.balanceDueMinor} > 0 AND ${salesInvoices.status} <> 'voided'`);
    } else if (opts?.statusFilter === 'paid') {
      invClauses.push(sql`${salesInvoices.balanceDueMinor} <= 0 AND ${salesInvoices.status} <> 'voided'`);
    }

    const invWhere = and(...invClauses);
    const baseInvQ = tx.select().from(salesInvoices).where(invWhere).orderBy(desc(salesInvoices.invoiceDate), desc(salesInvoices.createdAt), desc(salesInvoices.id));

    const [[totalRow], invRows, unitRows, empRows, acctRows] = await Promise.all([
      tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(salesInvoices).where(invWhere),
      limit !== undefined ? baseInvQ.limit(limit).offset(offset) : baseInvQ,
      tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)).orderBy(asc(businessUnits.priorityRank)),
      tx.select().from(employees).where(eq(employees.organizationId, organizationId)).orderBy(asc(employees.name)),
      tx.select({ code: accounts.code, name: accounts.name, isBankOrCash: accounts.isBankOrCash, status: accounts.status, allowPaymentReceipt: accounts.allowPaymentReceipt }).from(accounts).where(eq(accounts.organizationId, organizationId)).orderBy(asc(accounts.code)),
    ]);

    const invIds = invRows.map((i) => i.id);
    const pageScIds = invRows.filter((i) => i.docType === 'SC').map((i) => i.id);
    const pageCustIds = [...new Set(invRows.map((i) => i.customerId))];
    let custQuery;

    if (slim) {
      custQuery = pageCustIds.length > 0 ? tx.select().from(customers).where(and(eq(customers.organizationId, organizationId), inArray(customers.id, pageCustIds))) : Promise.resolve([]);
    } else {
      custQuery = tx.select().from(customers).where(eq(customers.organizationId, organizationId)).orderBy(asc(customers.businessName));
    }

    const [lineCountRows, sliceRows, custRows, prodRows, lotRows, balByCust, scSummaryById] = await Promise.all([
      invIds.length > 0 ? tx.select({ invoiceId: salesInvoiceLines.invoiceId, cnt: sql<number>`COUNT(*)::int` }).from(salesInvoiceLines).where(and(eq(salesInvoiceLines.organizationId, organizationId), isPaginated ? inArray(salesInvoiceLines.invoiceId, invIds) : sql`true`)).groupBy(salesInvoiceLines.invoiceId) : Promise.resolve([]),
      invIds.length > 0 ? tx.select({ documentId: invoiceUnitSlices.documentId, businessUnitId: invoiceUnitSlices.businessUnitId }).from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'SI'), isPaginated ? inArray(invoiceUnitSlices.documentId, invIds) : sql`true`)) : Promise.resolve([]),
      custQuery,
      slim ? Promise.resolve([]) : tx.select().from(products).where(eq(products.organizationId, organizationId)).orderBy(asc(products.code)),
      slim ? Promise.resolve([]) : tx.select({ id: stockLots.id, productId: stockLots.productId, lotCode: stockLots.lotCode, qtyRemainingBase: stockLots.qtyRemainingBase, supplierWarrantyUntil: stockLots.supplierWarrantyUntil }).from(stockLots).where(and(eq(stockLots.organizationId, organizationId), eq(stockLots.warehouseId, defaults.mainWarehouseId), sql`${stockLots.qtyRemainingBase} > 0`)),
      slim ? Promise.resolve(new Map<string, bigint>()) : queryPartyBalancesAsOfTx(tx, organizationId, 'customer'),
      loadSalesCreditSummariesTx(tx, organizationId, pageScIds),
    ]);

      const custById = new Map(custRows.map((c) => [c.id, c]));
      const unitById = new Map(unitRows.map((u) => [u.id, u.name]));
      const lineCountByInv = new Map(lineCountRows.map((r) => [r.invoiceId, r.cnt]));
      const divsByInv = new Map<string, string[]>();

      for (const s of sliceRows) {
        const list = divsByInv.get(s.documentId) ?? [];
        const uName = unitById.get(s.businessUnitId) ?? 'Unit';

        if (!list.includes(uName)) {
          list.push(uName);
        }

        divsByInv.set(s.documentId, list);
      }

      const lotsByProd = new Map<string, Array<{ id: string; lotCode: string; qtyRemaining: number; supplierWarrantyUntil: string | null }>>();

      for (const l of lotRows) {
        const qty = Number(l.qtyRemainingBase);

        if (qty <= 0) {
          continue;
        }

        const item = { id: l.id, lotCode: l.lotCode, qtyRemaining: qty, supplierWarrantyUntil: l.supplierWarrantyUntil };
        const list = lotsByProd.get(l.productId);

        if (list) {
          list.push(item);
        } else {
          lotsByProd.set(l.productId, [item]);
        }
      }

      return {
        totalInvoices: totalRow?.cnt ?? invRows.length,
        invoices: invRows.map((i) => {
          const c = custById.get(i.customerId);
          const scSummary = i.docType === 'SC' ? scSummaryById.get(i.id) : undefined;

          return {
            id: i.id, docType: i.docType, origin: i.origin, invoiceNumber: i.invoiceNumber, reference: i.reference ?? '',
            customerId: i.customerId, customerName: c?.businessName ?? 'Customer',
            customerAccountNo: c?.accountNumber ?? '', invoiceDate: i.invoiceDate, dueDate: i.dueDate,
            subtotal: minorToNumber(i.subtotalMinor), discount: minorToNumber(i.discountMinor),
            tax: minorToNumber(i.taxMinor), total: minorToNumber(i.totalMinor),
            paid: minorToNumber(i.paidMinor), credited: minorToNumber(i.creditedMinor),
            balanceDue: minorToNumber(i.balanceDueMinor), status: i.status,
            daysPastDue: calcDaysPastDue(todayIso, i.dueDate, i.docType, i.status, i.balanceDueMinor),
            divisions: divsByInv.get(i.id) ?? [], lineCount: lineCountByInv.get(i.id) ?? 0,
            returnItems: scSummary?.items,
            restockType: scSummary?.restockType,
            journalEntryId: i.journalEntryId,
          };
        }),
        customers: custRows.map((c) => ({
          id: c.id, accountNumber: c.accountNumber, name: c.businessName, phone: c.phone ?? '',
          termDays: c.termDays, creditLimit: minorToNumber(c.creditLimitMinor),
          openBalance: minorToNumber(balByCust.get(c.id) ?? 0n), defaultDiscountPct: c.defaultDiscountBps / 100,
        })),
        products: prodRows.map((p) => {
          const prodLots = lotsByProd.get(p.id) ?? [];

          return {
            id: p.id, code: p.code, name: p.name, salePrice: minorToNumber(p.salePriceMinor),
            defaultBusinessUnitId: p.defaultBusinessUnitId,
            stockOnHand: prodLots.reduce((a, b) => a + b.qtyRemaining, 0),
            lots: prodLots,
          };
        }),
        businessUnits: unitRows.map((u) => ({ id: u.id, code: u.code, name: u.name })),
        bankAccounts: acctRows
          .filter((a) => a.isBankOrCash && a.status === 'active' && a.allowPaymentReceipt)
          .map((a) => ({ code: a.code, name: a.name })),
        salespeople: empRows
          .filter((e) => e.commissionEligible && e.status === 'active')
          .map((e) => ({ id: e.id, name: e.name, commissionRatePct: e.commissionRateBps / 100 })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
