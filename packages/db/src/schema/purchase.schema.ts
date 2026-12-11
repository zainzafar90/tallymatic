import { sql } from 'drizzle-orm';
import {
  bigint,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { accounts, journalEntries } from './ledger.schema';
import { branches, organizations } from './organization.schema';
import { suppliers } from './party.schema';
import { products } from './product.schema';

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id),
    poNumber: varchar('po_number', { length: 64 }).notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    orderDate: varchar('order_date', { length: 10 }).notNull(),
    expectedDate: varchar('expected_date', { length: 10 }),
    currencyCode: varchar('currency_code', { length: 3 }).notNull().default('PKR'),
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1.00000000'),
    shipmentRef: varchar('shipment_ref', { length: 64 }),
    totalMinor: bigint('total_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    status: varchar('status', { length: 24 }).notNull().default('in_progress'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_po_org_num').on(t.organizationId, t.poNumber)]
);

export const purchaseOrderLines = pgTable(
  'purchase_order_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    purchaseOrderId: uuid('purchase_order_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    qtyOrderedBase: numeric('qty_ordered_base', { precision: 18, scale: 4 }).notNull(),
    qtyReceivedBase: numeric('qty_received_base', { precision: 18, scale: 4 }).notNull().default('0'),
    qtyBilledBase: numeric('qty_billed_base', { precision: 18, scale: 4 }).notNull().default('0'),
    unitCostMinor: bigint('unit_cost_minor', { mode: 'bigint' }).notNull(),
  },
  (t) => [index('idx_pol_po').on(t.purchaseOrderId)]
);

export const supplierBills = pgTable(
  'supplier_bills',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id),
    docType: varchar('doc_type', { length: 8 }).notNull().default('VI'),
    origin: varchar('origin', { length: 24 }).notNull().default('transaction'),
    billNumber: varchar('bill_number', { length: 64 }).notNull(),
    sourcePoId: uuid('source_po_id').references(() => purchaseOrders.id),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    billDate: varchar('bill_date', { length: 10 }).notNull(),
    dueDate: varchar('due_date', { length: 10 }).notNull(),
    currencyCode: varchar('currency_code', { length: 3 }).notNull().default('PKR'),
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1.00000000'),
    shipmentRef: varchar('shipment_ref', { length: 64 }),
    reference: varchar('reference', { length: 120 }),
    notes: text('notes'),
    subtotalTxnMinor: bigint('subtotal_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    taxTxnMinor: bigint('tax_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    totalTxnMinor: bigint('total_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    paidTxnMinor: bigint('paid_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    balanceDueTxnMinor: bigint('balance_due_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    subtotalMinor: bigint('subtotal_minor', { mode: 'bigint' }).notNull(),
    taxMinor: bigint('tax_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    totalMinor: bigint('total_minor', { mode: 'bigint' }).notNull(),
    paidMinor: bigint('paid_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    balanceDueMinor: bigint('balance_due_minor', { mode: 'bigint' }).notNull(),
    status: varchar('status', { length: 24 }).notNull().default('approved'),
    journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
    voidedByJournalId: uuid('voided_by_journal_id').references(() => journalEntries.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_vi_org_num').on(t.organizationId, t.docType, t.billNumber)]
);

export const supplierPayments = pgTable(
  'supplier_payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    docType: varchar('doc_type', { length: 8 }).notNull().default('VP'),
    voucherNo: varchar('voucher_no', { length: 64 }).notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    paymentDate: varchar('payment_date', { length: 10 }).notNull(),
    currencyCode: varchar('currency_code', { length: 3 }).notNull().default('PKR'),
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1.00000000'),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => accounts.id),
    paymentMode: varchar('payment_mode', { length: 24 }).notNull().default('bank_transfer'),
    reference: varchar('reference', { length: 120 }),
    notes: text('notes'),
    cashAmountTxnMinor: bigint('cash_amount_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    whtAmountTxnMinor: bigint('wht_amount_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    totalSettledTxnMinor: bigint('total_settled_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    unallocatedTxnMinor: bigint('unallocated_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    realizedFxGainLossMinor: bigint('realized_fx_gain_loss_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    cashAmountMinor: bigint('cash_amount_minor', { mode: 'bigint' }).notNull(),
    whtRateCode: varchar('wht_rate_code', { length: 24 }),
    whtAmountMinor: bigint('wht_amount_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    totalSettledMinor: bigint('total_settled_minor', { mode: 'bigint' }).notNull(),
    unallocatedMinor: bigint('unallocated_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    status: varchar('status', { length: 24 }).notNull().default('posted'),
    journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
    voidedByJournalId: uuid('voided_by_journal_id').references(() => journalEntries.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_vp_org_voucher').on(t.organizationId, t.docType, t.voucherNo)]
);
