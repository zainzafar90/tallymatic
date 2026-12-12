import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import {
  accounts, journalLines, supplierBills, costLayerConsumptions as c, inventoryCostLayers as l, products as p, purchaseBillAllocations as a,
  purchaseOrderLines as po, salesInvoiceLines as s, supplierBillExpenseLines as e, type TezAccountTx,
} from '@tezaccount/db';
import { toMinor } from '@tezaccount/shared';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { groupRows } from './report-table.js';

export interface ReportItem {
  productId: string | null;
  code: string;
  product: string;
  qty: bigint | null;
  amount: bigint;
}

export async function reportItemsTx(tx: TezAccountTx, org: string, customer: boolean, ids: string[], match?: SQL) {
  const lines = new Map<string, ReportItem[]>();

  function append(id: string, line: ReportItem) {
    const existing = lines.get(id);

    if (existing) {
      existing.push(line);
    } else {
      lines.set(id, [line]);
    }
  }

  const product = { productId: p.id, code: p.code, product: p.name };
  const stock = and(match, eq(p.organizationId, org), eq(p.id, l.productId));

  for (let i = 0; i < ids.length; i += 10000) {
    const chunk = ids.slice(i, i + 10000);

    if (customer) {
      const sales = await tx.select({
        id: s.invoiceId, productId: p.id, code: sql<string>`coalesce(${s.soldProductCode},${p.code})`,
        product: sql<string>`coalesce(${s.soldProductName},${p.name})`, qty: s.qtyBase, amount: s.lineTotalMinor,
      }).from(s).innerJoin(p, and(match, eq(p.organizationId, org), eq(p.id, s.productId)))
        .where(and(eq(s.organizationId, org), inArray(s.invoiceId, chunk))).orderBy(s.invoiceId, s.lineNo);

      for (const row of sales) {
        append(row.id, { ...row, qty: toMinor(row.qty, 4) });
      }

      continue;
    }

    const direct = await tx.select({
      ...product, id: l.sourceId, qty: l.qtyInBase, amount: sql`round(${l.qtyInBase} * ${l.unitCostMinor})`.mapWith(BigInt),
    }).from(l).innerJoin(p, stock)
      .where(and(eq(l.organizationId, org), eq(l.sourceType, 'VI'), inArray(l.sourceId, chunk))).orderBy(l.id);
    const allocations = await tx.select({ ...product, id: a.billId, qty: a.qtyBase, amount: a.amountMinor })
      .from(a).innerJoin(po, and(eq(po.organizationId, org), eq(a.orderLineId, po.id)))
      .innerJoin(p, and(match, eq(p.organizationId, org), eq(p.id, po.productId)))
      .where(and(eq(a.organizationId, org), inArray(a.billId, chunk))).orderBy(a.id);
    const credits = await tx.select({ ...product, id: c.consumerId, qty: c.qtyConsumedBase, amount: c.totalCostMinor })
      .from(c).innerJoin(l, and(eq(l.organizationId, org), eq(l.id, c.costLayerId))).innerJoin(p, stock)
      .where(and(eq(c.organizationId, org), eq(c.consumerType, 'VC'), inArray(c.consumerId, chunk))).orderBy(c.id);
    const postings = await tx.select({
      ...product, id: supplierBills.id, amount: sql`sum(${journalLines.debitBaseMinor})`.mapWith(BigInt),
    }).from(supplierBills)
      .innerJoin(journalLines, and(eq(journalLines.organizationId, org), eq(journalLines.journalEntryId, supplierBills.journalEntryId)))
      .innerJoin(p, and(match, eq(p.organizationId, org), eq(p.id, journalLines.productId)))
      .innerJoin(accounts, and(eq(accounts.organizationId, org), eq(accounts.id, journalLines.accountId)))
      .where(and(eq(supplierBills.organizationId, org), eq(supplierBills.docType, 'VI'), inArray(supplierBills.id, chunk),
        inArray(accounts.code, [NOMINAL_CODES.STOCK, NOMINAL_CODES.ACCRUALS, NOMINAL_CODES.SUPPLIES_EXPENSE])))
      .groupBy(supplierBills.id, p.id).orderBy(p.code);
    const expenses = match ? [] : await tx.select({ id: e.billId, product: e.description, code: accounts.code, amount: e.amountMinor })
      .from(e).innerJoin(accounts, and(eq(accounts.organizationId, org), eq(accounts.id, e.accountId)))
      .where(and(eq(e.organizationId, org), inArray(e.billId, chunk))).orderBy(e.id);

    /* Direct stock bills also have order allocations. */
    const layered = new Set(direct.map(row => row.id + row.productId));
    const withoutLayers = allocations.filter(row => !layered.has(row.id + row.productId));
    const groups = groupRows([...direct, ...withoutLayers], row => row.id + row.productId);
    const posted = new Map(postings.map(row => [row.id + row.productId, row]));

    for (const group of groups) {
      const key = group[0].id + group[0].productId;
      const record = posted.get(key);

      posted.delete(key);

      /* Services lack amounts. FX rounds totals independently. */
      if (record && (group.some(r => r.amount === null) || record.amount !== group.reduce((sum, r) => sum + (r.amount ?? 0n), 0n))) {
        append(record.id, { ...record, qty: group.reduce((sum, r) => sum + toMinor(r.qty, 4), 0n) });
        continue;
      }

      for (const row of group) {
        if (row.amount !== null) {
          append(row.id, { ...row, amount: row.amount, qty: toMinor(row.qty, 4) });
        }
      }
    }

    for (const row of posted.values()) {
      append(row.id, { ...row, qty: null });
    }

    for (const row of credits) {
      append(row.id, { ...row, qty: toMinor(row.qty, 4) });
    }

    for (const row of expenses) {
      append(row.id, { ...row, productId: null, qty: null });
    }
  }

  return lines;
}
