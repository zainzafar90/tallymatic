import { and, asc, desc, eq, gte, gt, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  costLayerConsumptions as usage, fulfillmentNotes, inventoryCostLayers as layers, journalEntries,
  products, stockLots as lots, stockTransfers, warehouses, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { isoDateSchema } from '@tezaccount/shared';
import { escapeLikeToken } from '../../infra/pagination.helper.js';
import { DomainError } from '../../infra/errors.js';

const historyQuery = z.object({
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  warehouseId: z.string().uuid().optional(),
  productId: z.string().uuid().optional(),
  dateFrom: isoDateSchema.optional(),
  dateTo: isoDateSchema.optional(),
  serialized: z.enum(['true', 'false']).optional(),
  balance: z.enum(['all', 'available', 'depleted', 'quarantine']).default('all'),
  sortBy: z.enum(['received', 'product', 'serial', 'remaining']).default('received'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
}).refine(q => !q.dateFrom || !q.dateTo || q.dateFrom <= q.dateTo);

export function getStockHistory(db: TezAccountDb, organizationId: string, query: Record<string, string>) {
  const parsed = historyQuery.safeParse(query);

  if (!parsed.success) {
    throw new DomainError('Invalid stock history filters', 400, 'INVALID_STOCK_FILTER');
  }

  const opts = parsed.data;
  const search = opts.q ? '%' + escapeLikeToken(opts.q.toLowerCase()) + '%' : null;
  const available = gt(lots.qtyRemainingBase, '0');
  const states = {
    all: undefined,
    available: and(available, sql`${warehouses.warehouseType} <> 'quarantine_claim'`),
    depleted: eq(lots.qtyRemainingBase, '0'),
    quarantine: and(available, eq(warehouses.warehouseType, 'quarantine_claim')),
  };
  const order = opts.sortDir === 'desc' ? desc : asc;
  const columns = { received: lots.receivedDate, product: products.name, serial: lots.serialNumber, remaining: lots.qtyRemainingBase };
  const filter = and(
    eq(lots.organizationId, organizationId), states[opts.balance],
    opts.serialized === 'true' ? isNotNull(lots.serialNumber) : undefined,
    opts.warehouseId ? eq(lots.warehouseId, opts.warehouseId) : undefined,
    opts.productId ? eq(lots.productId, opts.productId) : undefined,
    opts.dateFrom ? gte(lots.receivedDate, opts.dateFrom) : undefined,
    opts.dateTo ? lte(lots.receivedDate, opts.dateTo) : undefined,
    search ? sql`(lower(${products.code}) LIKE ${search} OR lower(${products.name}) LIKE ${search}
                  OR lower(${lots.serialNumber}) LIKE ${search} OR lower(${lots.lotCode}) LIKE ${search})` : undefined
  );
  const byProduct = and(eq(products.id, lots.productId), eq(products.organizationId, lots.organizationId));
  const byWarehouse = and(eq(warehouses.id, lots.warehouseId), eq(warehouses.organizationId, lots.organizationId));

  return withTenantTx(db, organizationId, async tx => {
    const [summary] = await tx.select({
      total: sql<number>`count(*)::int`, onHand: sql<string>`coalesce(sum(${lots.qtyRemainingBase}), 0)::text`,
    }).from(lots).innerJoin(products, byProduct).innerJoin(warehouses, byWarehouse).where(filter);
    const rows = await tx.select({
      id: lots.id, lotCode: lots.lotCode, serialNumber: lots.serialNumber, received: lots.receivedDate,
      source: lots.sourceDocType, units: lots.qtyReceivedBase, remaining: lots.qtyRemainingBase,
      code: products.code, product: products.name, warehouse: warehouses.name, warehouseType: warehouses.warehouseType,
      expiry: lots.shelfExpiryDate, warranty: lots.supplierWarrantyUntil,
    }).from(lots).innerJoin(products, byProduct).innerJoin(warehouses, byWarehouse).where(filter)
      .orderBy(order(columns[opts.sortBy]), order(lots.createdAt), order(lots.id)).limit(opts.limit).offset(opts.offset);
    const movements = rows.length ? await tx.select({
      lotId: layers.lotId, type: usage.consumerType, qty: usage.qtyConsumedBase,
      document: sql<string | null>`coalesce(${stockTransfers.transferNumber}, ${fulfillmentNotes.docNumber}, ${journalEntries.voucherNo})`,
      date: sql<string | null>`coalesce(${usage.effectiveDate}, ${stockTransfers.transferDate}, ${fulfillmentNotes.docDate}, ${journalEntries.entryDate})`,
      reversed: sql<boolean>`coalesce(${journalEntries.status} = 'reversed', false) OR coalesce(${fulfillmentNotes.status} = 'cancelled', false)`,
    }).from(layers)
      .innerJoin(usage, and(eq(usage.organizationId, organizationId), eq(usage.costLayerId, layers.id)))
      .leftJoin(journalEntries, and(eq(journalEntries.organizationId, organizationId), eq(usage.journalEntryId, journalEntries.id)))
      .leftJoin(stockTransfers, and(eq(stockTransfers.organizationId, organizationId), eq(usage.consumerType, 'TRF'), eq(usage.consumerId, stockTransfers.id)))
      .leftJoin(fulfillmentNotes, and(eq(fulfillmentNotes.organizationId, organizationId), eq(usage.consumerType, 'GDN'), eq(usage.consumerId, fulfillmentNotes.id)))
      .where(and(eq(layers.organizationId, organizationId), inArray(layers.lotId, rows.map(r => r.id))))
      .orderBy(usage.createdAt, usage.id) : [];
    const byLot = new Map<string, typeof movements>();

    for (const move of movements) {
      if (move.lotId) {
        const list = byLot.get(move.lotId) ?? [];

        list.push(move);
        byLot.set(move.lotId, list);
      }
    }

    return {
      total: summary?.total ?? 0, onHand: summary?.onHand ?? '0',
      rows: rows.map(row => ({ ...row, movements: byLot.get(row.id) ?? [] })),
    };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
