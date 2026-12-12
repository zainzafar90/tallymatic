import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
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
import { branches, organizations } from './organization.schema';
import { products, warehouses } from './product.schema';
import { salesInvoices, salesOrders } from './sales.schema';

export const salesOrderLines = pgTable(
  'sales_order_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => salesOrders.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    businessUnitId: uuid('business_unit_id')
      .notNull()
      .references(() => businessUnits.id),
    qtyOrdered: numeric('qty_ordered', { precision: 18, scale: 4 }).notNull(),
    qtyDispatched: numeric('qty_dispatched', { precision: 18, scale: 4 }).notNull().default('0'),
    qtyInvoiced: numeric('qty_invoiced', { precision: 18, scale: 4 }).notNull().default('0'),
    unitPriceMinor: bigint('unit_price_minor', { mode: 'bigint' }).notNull(),
    discountBps: integer('discount_bps').notNull().default(0),
    taxBps: integer('tax_bps').notNull().default(0),
    lineTotalMinor: bigint('line_total_minor', { mode: 'bigint' }).notNull(),
  },
  (t) => [
    index('idx_sol_order').on(t.organizationId, t.orderId),
    uniqueIndex('uq_sol_order_line').on(t.organizationId, t.orderId, t.lineNo),
  ]
);

export const fulfillmentNotes = pgTable(
  'fulfillment_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id),
    docType: varchar('doc_type', { length: 8 }).notNull().default('GDN'),
    docNumber: varchar('doc_number', { length: 64 }).notNull(),
    sourceOrderId: uuid('source_order_id'),
    partyType: varchar('party_type', { length: 16 }).notNull().default('customer'),
    partyId: uuid('party_id').notNull(),
    warehouseId: uuid('warehouse_id').references(() => warehouses.id),
    docDate: varchar('doc_date', { length: 10 }).notNull(),
    status: varchar('status', { length: 24 }).notNull().default('dispatched'),
    linkedInvoiceId: uuid('linked_invoice_id').references(() => salesInvoices.id),
    dispatchVoidedOn: varchar('dispatch_voided_on', { length: 10 }),
    linesJson: jsonb('lines_json').notNull().default([]),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_fulfillment_org_doc').on(t.organizationId, t.docType, t.docNumber),
    index('idx_fulfillment_org_date').on(t.organizationId, t.docType, t.docDate),
  ]
);

export const integrationConfigs = pgTable(
  'integration_configs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    provider: varchar('provider', { length: 32 }).notNull(),
    displayName: varchar('display_name', { length: 120 }).notNull(),
    enabled: boolean('enabled').notNull().default(false),
    configJson: jsonb('config_json').notNull().default({}),
    webhookSecretHash: text('webhook_secret_hash'),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    status: varchar('status', { length: 24 }).notNull().default('disconnected'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_integration_org_provider').on(t.organizationId, t.provider)]
);

export const outboundMessages = pgTable(
  'outbound_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    channel: varchar('channel', { length: 24 }).notNull(),
    recipient: varchar('recipient', { length: 180 }).notNull(),
    subject: varchar('subject', { length: 200 }),
    body: text('body').notNull(),
    entityType: varchar('entity_type', { length: 48 }),
    entityId: uuid('entity_id'),
    status: varchar('status', { length: 24 }).notNull().default('queued'),
    errorMessage: text('error_message'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_outbound_org_created').on(t.organizationId, t.createdAt)]
);

export const importBatches = pgTable(
  'import_batches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    sourceFormat: varchar('source_format', { length: 24 }).notNull().default('octal_csv'),
    entityType: varchar('entity_type', { length: 40 }).notNull(),
    status: varchar('status', { length: 24 }).notNull().default('validated'),
    totalRows: integer('total_rows').notNull().default(0),
    importedRows: integer('imported_rows').notNull().default(0),
    skippedRows: integer('skipped_rows').notNull().default(0),
    errorsJson: jsonb('errors_json').notNull().default([]),
    createdBy: varchar('created_by', { length: 120 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_import_batches_org').on(t.organizationId, t.createdAt)]
);

export const portalPaymentNotifications = pgTable(
  'portal_payment_notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').notNull(),
    invoiceId: uuid('invoice_id').references(() => salesInvoices.id),
    provider: varchar('provider', { length: 32 }).notNull().default('bank_transfer'),
    referenceNo: varchar('reference_no', { length: 120 }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    status: varchar('status', { length: 24 }).notNull().default('submitted'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_portal_pay_org_cust').on(t.organizationId, t.customerId)]
);
