import { bigint, index, numeric, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { organizations } from './organization.schema';

export const goodsReceiptLines = pgTable(
  'goods_receipt_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    receiptId: uuid('receipt_id').notNull(),
    orderLineId: uuid('order_line_id').notNull(),
    lotId: uuid('lot_id').notNull(),
    businessUnitId: uuid('business_unit_id').notNull(),
    journalEntryId: uuid('journal_entry_id').notNull(),
    qtyBase: numeric('qty_base', { precision: 18, scale: 4 }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    amountTxnMinor: bigint('amount_txn_minor', { mode: 'bigint' }).notNull(),
  },
  (t) => [
    uniqueIndex('uq_grl_org_lot').on(t.organizationId, t.lotId),
    uniqueIndex('uq_grl_org_id_order_line').on(t.organizationId, t.id, t.orderLineId),
    index('idx_grl_receipt').on(t.organizationId, t.receiptId),
  ]
);

export const purchaseBillAllocations = pgTable(
  'purchase_bill_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    billId: uuid('bill_id').notNull(),
    orderLineId: uuid('order_line_id').notNull(),
    receiptLineId: uuid('receipt_line_id'),
    qtyBase: numeric('qty_base', { precision: 18, scale: 4 }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }),
    amountTxnMinor: bigint('amount_txn_minor', { mode: 'bigint' }),
  },
  (t) => [
    uniqueIndex('uq_pba_receipt_bill').on(t.organizationId, t.receiptLineId, t.billId),
    index('idx_pba_bill').on(t.organizationId, t.billId),
  ]
);
