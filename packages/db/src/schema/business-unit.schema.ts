import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { accounts, journalEntries } from './ledger.schema';
import { organizations } from './organization.schema';

export const businessUnits = pgTable(
  'business_units',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 32 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    colorHex: varchar('color_hex', { length: 16 }).notNull().default('#0F766E'),
    priorityRank: integer('priority_rank').notNull().default(100),
    /* Null routes receipts through shared till clearing */
    defaultCashAccountId: uuid('default_cash_account_id').references(() => accounts.id),
    isDefault: boolean('is_default').notNull().default(false),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_business_units_org').on(t.organizationId),
    uniqueIndex('uq_business_units_org_code').on(t.organizationId, t.code),
  ]
);

/* Sum of remainingAmountMinor must equal document balanceDueMinor */
export const invoiceUnitSlices = pgTable(
  'invoice_unit_slices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    documentType: varchar('document_type', { length: 16 }).notNull(),
    documentId: uuid('document_id').notNull(),
    businessUnitId: uuid('business_unit_id')
      .notNull()
      .references(() => businessUnits.id),
    currencyCode: varchar('currency_code', { length: 3 }).notNull().default('PKR'),
    originalTxnMinor: bigint('original_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    creditedTxnMinor: bigint('credited_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    paidTxnMinor: bigint('paid_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    remainingTxnMinor: bigint('remaining_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    originalAmountMinor: bigint('original_amount_minor', { mode: 'bigint' }).notNull(),
    creditedAmountMinor: bigint('credited_amount_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    paidAmountMinor: bigint('paid_amount_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    remainingAmountMinor: bigint('remaining_amount_minor', { mode: 'bigint' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_ius_org_doc').on(t.organizationId, t.documentType, t.documentId),
    uniqueIndex('uq_ius_doc_unit').on(t.documentType, t.documentId, t.businessUnitId),
  ]
);

export const receiptUnitAllocations = pgTable(
  'receipt_unit_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    settlementType: varchar('settlement_type', { length: 16 }).notNull(),
    settlementId: uuid('settlement_id').notNull(),
    documentId: uuid('document_id').notNull(),
    businessUnitId: uuid('business_unit_id')
      .notNull()
      .references(() => businessUnits.id),
    allocationMode: varchar('allocation_mode', { length: 32 }).notNull(),
    allocatedTxnMinor: bigint('allocated_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    allocatedAmountMinor: bigint('allocated_amount_minor', { mode: 'bigint' }).notNull(),
    cashAmountMinor: bigint('cash_amount_minor', { mode: 'bigint' }),
    cashAccountId: uuid('cash_account_id').references(() => accounts.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_rua_org_settlement').on(t.organizationId, t.settlementId),
    index('idx_rua_org_unit').on(t.organizationId, t.businessUnitId),
  ]
);

export const interUnitClearingEntries = pgTable(
  'inter_unit_clearing_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    entryDate: varchar('entry_date', { length: 10 }).notNull(),
    reason: varchar('reason', { length: 48 }).notNull(),
    /* Null represents shared shop cashbox till */
    fromUnitId: uuid('from_unit_id').references(() => businessUnits.id),
    toUnitId: uuid('to_unit_id').references(() => businessUnits.id),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    sourceEntityType: varchar('source_entity_type', { length: 32 }),
    sourceEntityId: uuid('source_entity_id'),
    journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_iuce_org_date').on(t.organizationId, t.entryDate)]
);
