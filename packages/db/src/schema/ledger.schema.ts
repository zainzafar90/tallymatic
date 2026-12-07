import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { branches, organizations } from './organization.schema';
import { users } from './rbac.schema';

export const accountSections = pgTable(
  'account_sections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    category: varchar('category', { length: 20 }).notNull(),
    code: varchar('code', { length: 16 }).notNull(),
    name: varchar('name', { length: 160 }).notNull(),
    displayOrder: integer('display_order').notNull().default(0),
  },
  (t) => [
    index('idx_account_sections_org').on(t.organizationId),
    uniqueIndex('uq_account_sections_org_code').on(t.organizationId, t.code),
  ]
);

export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    sectionId: uuid('section_id')
      .notNull()
      .references(() => accountSections.id),
    category: varchar('category', { length: 20 }).notNull(),
    code: varchar('code', { length: 16 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    description: text('description'),
    currencyCode: varchar('currency_code', { length: 3 }).notNull().default('PKR'),
    isBankOrCash: boolean('is_bank_or_cash').notNull().default(false),
    isControlAccount: boolean('is_control_account').notNull().default(false),
    allowPaymentReceipt: boolean('allow_payment_receipt').notNull().default(true),
    allowOverdraft: boolean('allow_overdraft').notNull().default(false),
    bankName: varchar('bank_name', { length: 160 }),
    bankAccountNo: varchar('bank_account_no', { length: 80 }),
    iban: varchar('iban', { length: 48 }),
    isSystemAccount: boolean('is_system_account').notNull().default(false),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_accounts_org_cat').on(t.organizationId, t.category),
    uniqueIndex('uq_accounts_org_code').on(t.organizationId, t.code),
  ]
);

export const documentSequences = pgTable(
  'document_sequences',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id),
    docType: varchar('doc_type', { length: 16 }).notNull(),
    fiscalYear: varchar('fiscal_year', { length: 16 }).notNull(),
    prefix: varchar('prefix', { length: 24 }).notNull().default(''),
    nextNumber: integer('next_number').notNull().default(1),
  },
  (t) => [
    uniqueIndex('uq_doc_seq_org_branch_type_fy').on(
      t.organizationId,
      t.branchId,
      t.docType,
      t.fiscalYear
    ),
  ]
);

/* Posted journals are immutable; reverse instead of mutating */
export const journalEntries = pgTable(
  'journal_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id),
    voucherType: varchar('voucher_type', { length: 16 }).notNull(),
    voucherNo: varchar('voucher_no', { length: 64 }).notNull(),
    entryDate: varchar('entry_date', { length: 10 }).notNull(),
    reference: varchar('reference', { length: 120 }),
    memo: text('memo'),
    sourceEntityType: varchar('source_entity_type', { length: 48 }),
    sourceEntityId: uuid('source_entity_id'),
    status: varchar('status', { length: 24 }).notNull().default('draft'),
    reversalOfEntryId: uuid('reversal_of_entry_id'),
    reversedByEntryId: uuid('reversed_by_entry_id'),
    currencyCode: varchar('currency_code', { length: 3 }).notNull().default('PKR'),
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1.00000000'),
    createdBy: uuid('created_by').references(() => users.id),
    approvedBy: uuid('approved_by').references(() => users.id),
    postedBy: uuid('posted_by').references(() => users.id),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_je_org_date').on(t.organizationId, t.entryDate),
    index('idx_je_org_source').on(t.organizationId, t.sourceEntityType, t.sourceEntityId),
    uniqueIndex('uq_je_org_voucher').on(t.organizationId, t.branchId, t.voucherType, t.voucherNo),
  ]
);

export const journalLines = pgTable(
  'journal_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    journalEntryId: uuid('journal_entry_id')
      .notNull()
      .references(() => journalEntries.id, { onDelete: 'cascade' }),
    lineNo: integer('line_no').notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    description: text('description'),
    currencyCode: varchar('currency_code', { length: 3 }).notNull().default('PKR'),
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1.00000000'),
    debitTxnMinor: bigint('debit_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    creditTxnMinor: bigint('credit_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    debitBaseMinor: bigint('debit_base_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    creditBaseMinor: bigint('credit_base_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    branchId: uuid('branch_id').references(() => branches.id),
    businessUnitId: uuid('business_unit_id'),
    projectId: uuid('project_id'),
    costCenterId: uuid('cost_center_id'),
    partyType: varchar('party_type', { length: 24 }),
    partyId: uuid('party_id'),
    productId: uuid('product_id'),
    taxRateId: uuid('tax_rate_id'),
    cashSettledAt: timestamp('cash_settled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_jl_org_account').on(t.organizationId, t.accountId),
    index('idx_jl_entry').on(t.journalEntryId),
    index('idx_jl_org_unit').on(t.organizationId, t.businessUnitId),
    index('idx_jl_org_party').on(t.organizationId, t.partyType, t.partyId),
    index('idx_jl_org_project').on(t.organizationId, t.projectId),
  ]
);
