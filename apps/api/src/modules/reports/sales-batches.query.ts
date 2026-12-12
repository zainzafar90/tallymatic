import { and, asc, eq, inArray, notInArray } from 'drizzle-orm';
import { z } from 'zod';
import { prorateReturnMinor } from '@tezaccount/accounting-core';
import {
  auditLogs, costLayerConsumptions as consumptions, inventoryCostLayers as layers, salesInvoiceLines as items,
  salesInvoices as invoices, stockLots as lots, type TezAccountTx,
} from '@tezaccount/db';
import { toMinor } from '@tezaccount/shared';
import { groupRows } from './report-table.js';
import type { querySalesLinesTx } from './sales-register.query.js';

type SalesLine = Awaited<ReturnType<typeof querySalesLinesTx>>[number];
export type SignedSale = Omit<SalesLine, 'qty'> & { qty: bigint; lotId?: string; lot?: string };
const traceSchema = z.object({
  sourceLines: z.array(z.object({
    lineNo: z.number().int().positive(), sourceLineId: z.string().uuid(), priorQtyScaled: z.string().regex(/^\d+$/),
  })),
});

type Source = z.infer<typeof traceSchema>['sourceLines'][number];

function identity(line: Pick<SignedSale, 'branchId' | 'customerId' | 'productId'>, number: string | null) {
  return [line.branchId, line.customerId, line.productId, number].join('|');
}

async function loadSplits(tx: TezAccountTx, org: string, numbers: string[]) {
  return tx.select({
    branchId: invoices.branchId, customerId: invoices.customerId, number: invoices.invoiceNumber,
    productId: items.productId, lineId: items.id, sold: items.qtyBase, total: items.lineTotalMinor, tax: items.taxMinor,
    lotId: lots.id, lot: lots.lotCode, qty: consumptions.qtyConsumedBase, sequence: consumptions.allocationSeq,
  }).from(invoices)
    .innerJoin(items, and(eq(items.invoiceId, invoices.id), eq(items.organizationId, org)))
    .leftJoin(consumptions, and(eq(consumptions.invoiceLineId, items.id), eq(consumptions.organizationId, org)))
    .leftJoin(layers, and(eq(layers.id, consumptions.costLayerId), eq(layers.organizationId, org), eq(layers.productId, items.productId)))
    .leftJoin(lots, and(eq(lots.id, layers.lotId), eq(lots.organizationId, org), eq(lots.productId, items.productId)))
    .where(and(
      eq(invoices.organizationId, org), eq(invoices.docType, 'SI'), eq(invoices.origin, 'transaction'),
      notInArray(invoices.status, ['draft', 'pending_approval', 'voided']), inArray(invoices.invoiceNumber, numbers)
    )).orderBy(items.id, asc(consumptions.allocationSeq), asc(consumptions.costLayerId));
}

type Split = Awaited<ReturnType<typeof loadSplits>>[number];

function distribute(line: SignedSale, splits: Split[], source?: Source): SignedSale[] {
  const credit = line.docType === 'SC';
  const qty = credit ? -line.qty : line.qty;
  const sign = credit ? -1n : 1n;
  const first = splits[0];

  if (!first?.lotId || !first.lot || splits.some(row => !row.qty || !row.lotId)) {
    return [line];
  }

  const sold = toMinor(first.sold, 4);
  const prior = BigInt(source?.priorQtyScaled ?? '0');
  const allocated = splits.reduce((sum, row) => sum + toMinor(row.qty ?? '0', 4), 0n);

  if (sold !== allocated || prior + qty > sold || (!credit && qty !== sold)) {
    return [line];
  }

  if (splits.every(row => row.lotId === first.lotId)) {
    return [{ ...line, lotId: first.lotId, lot: first.lot }];
  }

  const ordered = new Set(splits.map(row => row.sequence)).size === splits.length;

  if (credit && qty !== sold && (!source || !ordered)) {
    return [line];
  }

  const useOriginal = (amount: bigint, original: bigint) => prorateReturnMinor(original, sold, qty, prior) === amount * sign;
  const originalTotal = useOriginal(line.total, first.total);
  const originalTax = useOriginal(line.tax, first.tax);
  const result: SignedSale[] = [];
  let offset = 0n;

  for (const split of splits) {
    const start = offset > prior ? offset : prior;

    offset += toMinor(split.qty ?? '0', 4);

    const end = offset < prior + qty ? offset : prior + qty;
    const take = end - start;

    if (take <= 0n) {
      continue;
    }

    const part = (amount: bigint) => sign * prorateReturnMinor(amount * sign, qty, take, start - prior);

    result.push({
      ...line, lotId: split.lotId ?? undefined, lot: split.lot ?? undefined,
      qty: sign * take, discount: part(line.discount),
      tax: originalTax ? sign * prorateReturnMinor(first.tax, sold, take, start) : part(line.tax),
      total: originalTotal ? sign * prorateReturnMinor(first.total, sold, take, start) : part(line.total),
    });
  }

  return result;
}

export async function salesByBatchTx(tx: TezAccountTx, org: string, lines: SignedSale[]) {
  const credits = [...new Set(lines.filter(line => line.docType === 'SC').map(line => line.invoiceId))];
  const sources = new Map<string, Source>();

  for (let i = 0; i < credits.length; i += 5000) {
    const logs = await tx.select({ id: auditLogs.entityId, diff: auditLogs.diffJson }).from(auditLogs).where(and(
      eq(auditLogs.organizationId, org), eq(auditLogs.entityType, 'sales_credit'), eq(auditLogs.eventType, 'post'),
      inArray(auditLogs.entityId, credits.slice(i, i + 5000))
    ));

    for (const log of logs) {
      const trace = traceSchema.safeParse(log.diff);

      for (const source of trace.data?.sourceLines ?? []) {
        sources.set(log.id + '/' + source.lineNo, source);
      }
    }
  }

  const numbers = [...new Set(lines.map(line => line.docType === 'SC' ? line.reference ?? '' : line.number).filter(Boolean))];
  const byId = new Map<string, Split[]>();
  const original = new Map<string, Split[] | null>();

  for (let i = 0; i < numbers.length; i += 5000) {
    const rows = await loadSplits(tx, org, numbers.slice(i, i + 5000));

    for (const group of groupRows(rows, row => row.lineId)) {
      const key = identity(group[0], group[0].number);

      byId.set(group[0].lineId, group);
      original.set(key, original.has(key) ? null : group);
    }
  }

  return lines.flatMap(line => {
    if (line.docType === 'SI') {
      return distribute(line, byId.get(line.lineId) ?? []);
    }

    const source = sources.get(line.invoiceId + '/' + line.line);
    const key = identity(line, line.reference);
    const splits = source ? byId.get(source.sourceLineId) : original.get(key);

    if (!splits?.[0] || identity(splits[0], splits[0].number) !== key) {
      return [line];
    }

    return distribute(line, splits, source);
  });
}
