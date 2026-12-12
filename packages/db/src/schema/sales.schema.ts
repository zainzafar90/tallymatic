import { sql } from 'drizzle-orm';
import {
  bigint,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { businessUnits } from './business-unit.schema';
import { accounts, journalEntries } from './ledger.schema';
import { branches, organizations } from './organization.schema';
import { customers, employees } from './party.schema';
import { products, uoms, warehouses } from './product.schema';
import { stockLots } from './stock-lot.schema';

export const salesOrders = pgTable(
  'sales_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id),
    docType: varchar('doc_type', { length: 8 }).notNull().default('SO'),
    docNumber: varchar('doc_number', { length: 64 }).notNull(),
    sourceQuoteId: uuid('source_quote_id'),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    salespersonId: uuid('salesperson_id').references(() => employees.id),
    docDate: varchar('doc_date', { length: 10 }).notNull(),
    dueDate: varchar('due_date', { length: 10 }),
    currencyCode: varchar('currency_code', { length: 3 }).notNull().default('PKR'),
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1.00000000'),
    totalMinor: bigint('total_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    status: varchar('status', { length: 24 }).notNull().default('in_progress'),
    reference: varchar('reference', { length: 120 }),
    version: integer('version').notNull().default(1),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_sales_orders_org_doc').on(t.organizationId, t.docType, t.docNumber),
    index('idx_so_org_type_date').on(t.organizationId, t.docType, t.docDate),
  ]
);

export const salesInvoices = pgTable(
  'sales_invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id),
    docType: varchar('doc_type', { length: 8 }).notNull().default('SI'),
    origin: varchar('origin', { length: 24 }).notNull().default('transaction'),
    invoiceNumber: varchar('invoice_number', { length: 64 }).notNull(),
    sourceOrderId: uuid('source_order_id').references(() => salesOrders.id),
    sourceDispatchId: uuid('source_dispatch_id'),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    priceListId: uuid('price_list_id'),
    salespersonId: uuid('salesperson_id').references(() => employees.id),
    invoiceDate: varchar('invoice_date', { length: 10 }).notNull(),
    dueDate: varchar('due_date', { length: 10 }).notNull(),
    currencyCode: varchar('currency_code', { length: 3 }).notNull().default('PKR'),
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1.00000000'),
    subtotalMinor: bigint('subtotal_minor', { mode: 'bigint' }).notNull(),
    discountMinor: bigint('discount_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    taxMinor: bigint('tax_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    totalMinor: bigint('total_minor', { mode: 'bigint' }).notNull(),
    paidMinor: bigint('paid_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    creditedMinor: bigint('credited_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    balanceDueMinor: bigint('balance_due_minor', { mode: 'bigint' }).notNull(),
    commissionMinor: bigint('commission_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    status: varchar('status', { length: 24 }).notNull().default('approved'),
    journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
    voidedByJournalId: uuid('voided_by_journal_id').references(() => journalEntries.id),
    fiscalStatus: varchar('fiscal_status', { length: 24 }).notNull().default('disabled'),
    fbrInvoiceNumber: varchar('fbr_invoice_number', { length: 80 }),
    fbrQrPayload: text('fbr_qr_payload'),
    fbrSubmittedAt: timestamp('fbr_submitted_at', { withTimezone: true }),
    fbrErrorJson: jsonb('fbr_error_json'),
    reference: varchar('reference', { length: 120 }),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_si_org_cust_date').on(t.organizationId, t.customerId, t.invoiceDate),
    index('idx_si_org_date').on(t.organizationId, t.invoiceDate),
    uniqueIndex('uq_si_org_num').on(t.organizationId, t.branchId, t.docType, t.invoiceNumber),
  ]
);

export const salesInvoiceLines = pgTable(
  'sales_invoice_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => salesInvoices.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    businessUnitId: uuid('business_unit_id')
      .notNull()
      .references(() => businessUnits.id),
    warehouseId: uuid('warehouse_id').references(() => warehouses.id),
    lotId: uuid('lot_id').references(() => stockLots.id),
    serialNumber: varchar('serial_number', { length: 120 }),
    uomId: uuid('uom_id').references(() => uoms.id),
    qtyUom: numeric('qty_uom', { precision: 18, scale: 4 }).notNull(),
    conversionFactor: numeric('conversion_factor', { precision: 18, scale: 6 }).notNull().default('1'),
    qtyBase: numeric('qty_base', { precision: 18, scale: 4 }).notNull(),
    creditedQtyBase: numeric('credited_qty_base', { precision: 18, scale: 4 }).notNull().default('0'),
    unitPriceMinor: bigint('unit_price_minor', { mode: 'bigint' }).notNull(),
    listPriceMinor: bigint('list_price_minor', { mode: 'bigint' }),
    priceSource: varchar('price_source', { length: 24 }).notNull().default('catalog'),
    soldProductCode: varchar('sold_product_code', { length: 64 }),
    soldProductName: varchar('sold_product_name', { length: 255 }),
    discountBps: integer('discount_bps').notNull().default(0),
    discountMinor: bigint('discount_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    taxBps: integer('tax_bps').notNull().default(0),
    taxMinor: bigint('tax_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    lineTotalMinor: bigint('line_total_minor', { mode: 'bigint' }).notNull(),
    claimExpiresAt: varchar('claim_expires_at', { length: 10 }),
    lotSupplierWarrantyUntil: varchar('lot_supplier_warranty_until', { length: 10 }),
  },
  (t) => [
    index('idx_sil_invoice').on(t.invoiceId),
    index('idx_sil_unit').on(t.organizationId, t.businessUnitId),
  ]
);

export const salesReceipts = pgTable(
  'sales_receipts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id),
    docType: varchar('doc_type', { length: 8 }).notNull().default('SR'),
    voucherNo: varchar('voucher_no', { length: 64 }).notNull(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    receiptDate: varchar('receipt_date', { length: 10 }).notNull(),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => accounts.id),
    paymentMode: varchar('payment_mode', { length: 24 }).notNull().default('cash'),
    allocationMode: varchar('allocation_mode', { length: 32 }).notNull().default('pro_rata'),
    cashAmountMinor: bigint('cash_amount_minor', { mode: 'bigint' }).notNull(),
    whtAmountMinor: bigint('wht_amount_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    totalSettledMinor: bigint('total_settled_minor', { mode: 'bigint' }).notNull(),
    unallocatedMinor: bigint('unallocated_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    status: varchar('status', { length: 24 }).notNull().default('posted'),
    journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
    voidedByJournalId: uuid('voided_by_journal_id').references(() => journalEntries.id),
    reference: varchar('reference', { length: 120 }),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_sr_org_voucher').on(t.organizationId, t.branchId, t.docType, t.voucherNo)]
);
