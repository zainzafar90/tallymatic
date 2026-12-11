import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  customers,
  products,
  salesInvoiceLines,
  salesInvoices,
  withTenantTx,
  type TezAccountDb,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { buildSearchTextTokenSql } from '../../infra/pagination.helper.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';

export interface StatementLineItemDto {
  productCode: string;
  productName: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
}

export async function loadStatementInvoiceItemsTx(
  tx: TezAccountTx,
  organizationId: string,
  customerId: string,
  journalIds: string[]
): Promise<Map<string, StatementLineItemDto[]>> {
  if (journalIds.length === 0) {
    return new Map();
  }

  const invRows = await tx
    .select({ id: salesInvoices.id, journalEntryId: salesInvoices.journalEntryId })
    .from(salesInvoices)
    .where(
      and(
        eq(salesInvoices.organizationId, organizationId),
        eq(salesInvoices.customerId, customerId),
        ne(salesInvoices.origin, 'opening_balance'),
        sql`${salesInvoices.reference} IS DISTINCT FROM 'OPENING-BALANCE'`,
        sql`${salesInvoices.invoiceNumber} NOT LIKE 'OB-%'`,
        inArray(salesInvoices.journalEntryId, journalIds)
      )
    );

  if (invRows.length === 0) {
    return new Map();
  }

  const invIds = invRows.map((r) => r.id);
  const journalByInvId = new Map<string, string>();

  for (const r of invRows) {
    if (r.journalEntryId) {
      journalByInvId.set(r.id, r.journalEntryId);
    }
  }

  const lineRows = await tx
    .select({
      invoiceId: salesInvoiceLines.invoiceId,
      qtyBase: salesInvoiceLines.qtyBase,
      unitPriceMinor: salesInvoiceLines.unitPriceMinor,
      lineTotalMinor: salesInvoiceLines.lineTotalMinor,
      productCode: products.code,
      productName: products.name,
    })
    .from(salesInvoiceLines)
    .innerJoin(products, eq(salesInvoiceLines.productId, products.id))
    .where(and(eq(salesInvoiceLines.organizationId, organizationId), inArray(salesInvoiceLines.invoiceId, invIds)))
    .orderBy(asc(salesInvoiceLines.lineNo), asc(salesInvoiceLines.id));

  const map = new Map<string, StatementLineItemDto[]>();

  for (const l of lineRows) {
    if (l.productName.trim().toLowerCase() === 'opening balance b/f') {
      continue;
    }

    const jId = journalByInvId.get(l.invoiceId);

    if (!jId) {
      continue;
    }

    const list = map.get(jId) ?? [];

    list.push({
      productCode: l.productCode,
      productName: l.productName,
      qty: Number(l.qtyBase),
      unitPrice: minorToNumber(l.unitPriceMinor),
      lineTotal: minorToNumber(l.lineTotalMinor),
    });
    map.set(jId, list);
  }

  return map;
}

export async function listSalesCustomersRegister(
  db: TezAccountDb,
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
      const tokenSql = buildSearchTextTokenSql(q);
      const custWhere = tokenSql ? and(eq(customers.organizationId, organizationId), tokenSql) : eq(customers.organizationId, organizationId);
      const custQ = tx.select().from(customers).where(custWhere).orderBy(asc(customers.businessName), asc(customers.id));
      const [[cnt], rows, balByCust] = await Promise.all([
        tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(customers).where(custWhere),
        limit !== undefined ? custQ.limit(limit).offset(offset) : custQ,
        queryPartyBalancesAsOfTx(tx, organizationId, 'customer'),
      ]);

      let totalOpenMinor = 0n;

      for (const amt of balByCust.values()) {
        totalOpenMinor += amt;
      }

      return {
        totalCustomers: cnt?.cnt ?? rows.length,
        totalOpenBalance: minorToNumber(totalOpenMinor),
        customers: rows.map((c) => ({
          id: c.id,
          accountNumber: c.accountNumber,
          name: c.businessName,
          phone: c.phone ?? '',
          termDays: c.termDays,
          creditLimit: minorToNumber(c.creditLimitMinor),
          openBalance: minorToNumber(balByCust.get(c.id) ?? 0n),
          defaultDiscountPct: c.defaultDiscountBps / 100,
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
