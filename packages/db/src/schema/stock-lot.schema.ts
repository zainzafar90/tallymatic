import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  uniqueIndex,
  integer,
  numeric,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { journalEntries } from './ledger.schema';
import { organizations } from './organization.schema';
import { suppliers } from './party.schema';
import { products, warehouses } from './product.schema';

/* Dual-clock lot: physical shelfExpiryDate plus supplierWarrantyUntil */
export const stockLots = pgTable(
  'stock_lots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    supplierId: uuid('supplier_id').references(() => suppliers.id),
    lotCode: varchar('lot_code', { length: 80 }).notNull(),
    serialNumber: varchar('serial_number', { length: 120 }),
    receivedDate: varchar('received_date', { length: 10 }).notNull(),
    mfgDate: varchar('mfg_date', { length: 10 }),
    shelfExpiryDate: varchar('shelf_expiry_date', { length: 10 }),
    supplierWarrantyUntil: varchar('supplier_warranty_until', { length: 10 }),
    sourceDocType: varchar('source_doc_type', { length: 16 }),
    sourceDocId: uuid('source_doc_id'),
    qtyReceivedBase: numeric('qty_received_base', { precision: 18, scale: 4 }).notNull(),
    qtyRemainingBase: numeric('qty_remaining_base', { precision: 18, scale: 4 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_stock_lots_org_prod_wh').on(t.organizationId, t.productId, t.warehouseId),
    index('idx_stock_lots_org_warranty').on(t.organizationId, t.supplierWarrantyUntil),
    uniqueIndex('uq_available_serial').on(t.organizationId, sql`lower(btrim(${t.serialNumber}))`)
      .where(sql`${t.serialNumber} IS NOT NULL AND ${t.qtyRemainingBase} > 0`),
    index('idx_lots_received').on(t.organizationId, t.receivedDate, t.id),
    index('idx_stock_lots_org_expiry').on(t.organizationId, t.shelfExpiryDate),
  ]
);

export const inventoryCostLayers = pgTable(
  'inventory_cost_layers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    lotId: uuid('lot_id').references(() => stockLots.id),
    layerDate: varchar('layer_date', { length: 10 }).notNull(),
    sourceType: varchar('source_type', { length: 16 }).notNull(),
    sourceId: uuid('source_id').notNull(),
    qtyInBase: numeric('qty_in_base', { precision: 18, scale: 4 }).notNull(),
    qtyRemainingBase: numeric('qty_remaining_base', { precision: 18, scale: 4 }).notNull(),
    unitCostMinor: bigint('unit_cost_minor', { mode: 'bigint' }).notNull(),
    landedCostPerUnitMinor: bigint('landed_cost_per_unit_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    remainingCostMinor: bigint('remaining_cost_minor', { mode: 'bigint' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_cost_layers_fifo').on(t.organizationId, t.productId, t.warehouseId, t.layerDate)]
);

export const costLayerConsumptions = pgTable(
  'cost_layer_consumptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    costLayerId: uuid('cost_layer_id')
      .notNull()
      .references(() => inventoryCostLayers.id),
    consumerType: varchar('consumer_type', { length: 16 }).notNull(),
    consumerId: uuid('consumer_id').notNull(),
    effectiveDate: varchar('effective_date', { length: 10 }),
    invoiceLineId: uuid('invoice_line_id'),
    allocationSeq: integer('allocation_seq').notNull().default(0),
    warrantySnapshotCaptured: boolean('warranty_snapshot_captured').notNull().default(false),
    claimExpiresAt: varchar('claim_expires_at', { length: 10 }),
    lotSupplierWarrantyUntil: varchar('lot_supplier_warranty_until', { length: 10 }),
    qtyConsumedBase: numeric('qty_consumed_base', { precision: 18, scale: 4 }).notNull(),
    unitTotalCostMinor: bigint('unit_total_cost_minor', { mode: 'bigint' }).notNull(),
    totalCostMinor: bigint('total_cost_minor', { mode: 'bigint' }).notNull(),
    journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_clc_consumer').on(t.organizationId, t.consumerType, t.consumerId),
    index('idx_clc_org_layer').on(t.organizationId, t.costLayerId),
  ]
);
