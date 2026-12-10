import { sql } from 'drizzle-orm';
import {
  bigint,
  index,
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
import { organizations } from './organization.schema';
import { products, warehouses } from './product.schema';
import { users } from './rbac.schema';
import { salesInvoices } from './sales.schema';

export const stockTransfers = pgTable(
  'stock_transfers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    transferNumber: varchar('transfer_number', { length: 64 }).notNull(),
    transferDate: varchar('transfer_date', { length: 10 }).notNull(),
    fromWarehouseId: uuid('from_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    toWarehouseId: uuid('to_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    businessUnitId: uuid('business_unit_id').references(() => businessUnits.id),
    qtyBase: numeric('qty_base', { precision: 18, scale: 4 }).notNull(),
    totalCostMinor: bigint('total_cost_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    status: varchar('status', { length: 24 }).notNull().default('completed'),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_stock_transfers_org_date').on(t.organizationId, t.transferDate),
    uniqueIndex('uq_stock_transfers_org_no').on(t.organizationId, t.transferNumber),
  ]
);

export const exchangeRates = pgTable(
  'exchange_rates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    currencyCode: varchar('currency_code', { length: 3 }).notNull(),
    effectiveDate: varchar('effective_date', { length: 10 }).notNull(),
    rateToBase: numeric('rate_to_base', { precision: 18, scale: 8 }).notNull(),
    source: varchar('source', { length: 32 }).notNull().default('manual'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_fx_rates_org_ccy_date').on(t.organizationId, t.currencyCode, t.effectiveDate),
    index('idx_fx_rates_org_ccy').on(t.organizationId, t.currencyCode),
  ]
);

export const fxRevaluations = pgTable(
  'fx_revaluations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    voucherNo: varchar('voucher_no', { length: 64 }).notNull(),
    revaluationDate: varchar('revaluation_date', { length: 10 }).notNull(),
    revaluationKind: varchar('revaluation_kind', { length: 24 }).notNull().default('account'),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    partyId: uuid('party_id'),
    currencyCode: varchar('currency_code', { length: 3 }).notNull(),
    foreignBalanceMinor: bigint('foreign_balance_minor', { mode: 'bigint' }).notNull(),
    closingRate: numeric('closing_rate', { precision: 18, scale: 8 }).notNull(),
    gainLossMinor: bigint('gain_loss_minor', { mode: 'bigint' }).notNull(),
    journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
    reversalDate: varchar('reversal_date', { length: 10 }),
    reversalJournalEntryId: uuid('reversal_journal_entry_id').references(() => journalEntries.id),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_fx_reval_org_date').on(t.organizationId, t.revaluationDate),
    uniqueIndex('uq_fx_reval_org_voucher').on(t.organizationId, t.voucherNo),
  ]
);

export const fiscalOutboxEvents = pgTable(
  'fiscal_outbox_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => salesInvoices.id, { onDelete: 'cascade' }),
    fiscalMode: varchar('fiscal_mode', { length: 20 }).notNull(),
    status: varchar('status', { length: 24 }).notNull().default('queued'),
    fbrInvoiceNo: varchar('fbr_invoice_no', { length: 80 }),
    payloadJson: jsonb('payload_json').notNull(),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (t) => [
    index('idx_fiscal_outbox_org_status').on(t.organizationId, t.status),
    uniqueIndex('uq_fiscal_outbox_org_inv').on(t.organizationId, t.invoiceId),
  ]
);
