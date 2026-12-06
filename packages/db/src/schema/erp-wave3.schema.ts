import { sql } from 'drizzle-orm';
import {
  bigint,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { accounts, journalEntries } from './ledger.schema';
import { organizations } from './organization.schema';
import { suppliers } from './party.schema';
import { products } from './product.schema';

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 32 }).notNull(),
    name: varchar('name', { length: 180 }).notNull(),
    budgetMinor: bigint('budget_minor', { mode: 'bigint' }).default(sql`0`),
    status: varchar('status', { length: 24 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_projects_org_code').on(t.organizationId, t.code)]
);

export const budgets = pgTable(
  'budgets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 160 }).notNull(),
    fiscalYear: varchar('fiscal_year', { length: 16 }).notNull(),
    projectId: uuid('project_id').references(() => projects.id),
    linesJson: jsonb('lines_json').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_budgets_org_fy').on(t.organizationId, t.fiscalYear)]
);

export const fixedAssets = pgTable(
  'fixed_assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    assetCode: varchar('asset_code', { length: 40 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    acquisitionDate: varchar('acquisition_date', { length: 10 }).notNull(),
    costMinor: bigint('cost_minor', { mode: 'bigint' }).notNull(),
    salvageMinor: bigint('salvage_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    usefulLifeMonths: integer('useful_life_months').notNull(),
    depreciationMethod: varchar('depreciation_method', { length: 24 }).notNull().default('slm'),
    assetAccountId: uuid('asset_account_id').references(() => accounts.id),
    depreciationExpenseAccountId: uuid('depreciation_expense_account_id').references(() => accounts.id),
    accumulatedDepAccountId: uuid('accumulated_dep_account_id').references(() => accounts.id),
    status: varchar('status', { length: 24 }).notNull().default('active'),
  },
  (t) => [uniqueIndex('uq_fixed_assets_org_code').on(t.organizationId, t.assetCode)]
);

export const boms = pgTable(
  'boms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 40 }).notNull(),
    finishedProductId: uuid('finished_product_id')
      .notNull()
      .references(() => products.id),
    componentsJson: jsonb('components_json').notNull(),
    laborCostMinor: bigint('labor_cost_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    overheadCostMinor: bigint('overhead_cost_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    expectedWastageBps: integer('expected_wastage_bps').notNull().default(0),
  },
  (t) => [uniqueIndex('uq_boms_org_code').on(t.organizationId, t.code)]
);

export const lettersOfCredit = pgTable(
  'letters_of_credit',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    lcNumber: varchar('lc_number', { length: 64 }).notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    currencyCode: varchar('currency_code', { length: 3 }).notNull().default('USD'),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    marginDepositMinor: bigint('margin_deposit_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    openDate: varchar('open_date', { length: 10 }).notNull(),
    maturityDate: varchar('maturity_date', { length: 10 }).notNull(),
    status: varchar('status', { length: 24 }).notNull().default('open'),
    journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
    notes: text('notes'),
  },
  (t) => [uniqueIndex('uq_lc_org_num').on(t.organizationId, t.lcNumber)]
);

export const landedCosts = pgTable(
  'landed_costs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    reference: varchar('reference', { length: 64 }).notNull(),
    date: varchar('date', { length: 10 }).notNull(),
    allocationMethod: varchar('allocation_method', { length: 24 }).notNull().default('by_value'),
    totalChargesMinor: bigint('total_charges_minor', { mode: 'bigint' }).notNull(),
    targetCostLayerIds: jsonb('target_cost_layer_ids').$type<string[]>().notNull(),
    journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
  },
  (t) => [index('idx_landed_costs_org').on(t.organizationId, t.date)]
);
