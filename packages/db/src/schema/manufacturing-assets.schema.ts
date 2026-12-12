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
import { customers, suppliers } from './party.schema';
import { products } from './product.schema';
import { supplierBills } from './purchase.schema';
import { users } from './rbac.schema';

export interface BudgetLineJson {
  accountCode: string;
  annualBudgetMinor: string;
  monthlyMinor?: string[];
}

export interface BomComponentJson {
  productId: string;
  qtyPerBatch: number;
  subBomId?: string;
  wastageBps?: number;
}

export interface LandedCostAllocationJson {
  layerId: string;
  productId: string;
  allocatedTotalMinor: string;
  addedPerUnitMinor: string;
  inventoryCapitalizedMinor: string;
  cogsCatchupMinor: string;
  cogsByConsumption?: Record<string, string>;
}

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 32 }).notNull(),
    name: varchar('name', { length: 180 }).notNull(),
    budgetMinor: bigint('budget_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    startDate: varchar('start_date', { length: 10 }),
    endDate: varchar('end_date', { length: 10 }),
    customerId: uuid('customer_id').references(() => customers.id),
    notes: text('notes'),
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
    startDate: varchar('start_date', { length: 10 }).notNull().default(''),
    endDate: varchar('end_date', { length: 10 }).notNull().default(''),
    projectId: uuid('project_id').references(() => projects.id),
    businessUnitId: uuid('business_unit_id').references(() => businessUnits.id),
    linesJson: jsonb('lines_json').$type<BudgetLineJson[]>().notNull(),
    status: varchar('status', { length: 24 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_budgets_org_fy').on(t.organizationId, t.fiscalYear),
    uniqueIndex('uq_budgets_org_fy_name').on(t.organizationId, t.fiscalYear, t.name),
  ]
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
    category: varchar('category', { length: 64 }).notNull().default('Equipment'),
    branchId: uuid('branch_id').references(() => branches.id),
    sourceBillId: uuid('source_bill_id').references(() => supplierBills.id),
    acquisitionDate: varchar('acquisition_date', { length: 10 }).notNull(),
    costMinor: bigint('cost_minor', { mode: 'bigint' }).notNull(),
    salvageMinor: bigint('salvage_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    usefulLifeMonths: integer('useful_life_months').notNull(),
    depreciationMethod: varchar('depreciation_method', { length: 24 }).notNull().default('slm'),
    depreciationStartPolicy: varchar('depreciation_start_policy', { length: 24 }).notNull().default('full_month'),
    wdvRateBps: integer('wdv_rate_bps').notNull().default(0),
    openingAccumulatedDepMinor: bigint('opening_accumulated_dep_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    accumulatedDepMinor: bigint('accumulated_dep_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    lastDepreciationDate: varchar('last_depreciation_date', { length: 10 }),
    assetAccountId: uuid('asset_account_id').references(() => accounts.id),
    depreciationExpenseAccountId: uuid('depreciation_expense_account_id').references(() => accounts.id),
    accumulatedDepAccountId: uuid('accumulated_dep_account_id').references(() => accounts.id),
    businessUnitId: uuid('business_unit_id').references(() => businessUnits.id),
    projectId: uuid('project_id').references(() => projects.id),
    acquisitionJournalEntryId: uuid('acquisition_journal_entry_id').references(() => journalEntries.id),
    disposalDate: varchar('disposal_date', { length: 10 }),
    disposalProceedsMinor: bigint('disposal_proceeds_minor', { mode: 'bigint' }),
    disposalGainLossMinor: bigint('disposal_gain_loss_minor', { mode: 'bigint' }),
    disposalJournalEntryId: uuid('disposal_journal_entry_id').references(() => journalEntries.id),
    status: varchar('status', { length: 24 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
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
    name: varchar('name', { length: 180 }).notNull().default(''),
    finishedProductId: uuid('finished_product_id')
      .notNull()
      .references(() => products.id),
    yieldQtyBase: numeric('yield_qty_base', { precision: 18, scale: 4 }).notNull().default('1'),
    componentsJson: jsonb('components_json').$type<BomComponentJson[]>().notNull(),
    laborCostMinor: bigint('labor_cost_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    overheadCostMinor: bigint('overhead_cost_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    expectedWastageBps: integer('expected_wastage_bps').notNull().default(0),
    status: varchar('status', { length: 24 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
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
    exchangeRate: numeric('exchange_rate', { precision: 18, scale: 8 }).notNull().default('1.00000000'),
    baseAmountMinor: bigint('base_amount_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    marginDepositMinor: bigint('margin_deposit_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    bankChargesMinor: bigint('bank_charges_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    bankAccountId: uuid('bank_account_id').references(() => accounts.id),
    businessUnitId: uuid('business_unit_id').references(() => businessUnits.id),
    linkedBillId: uuid('linked_bill_id').references(() => supplierBills.id),
    shipmentRef: varchar('shipment_ref', { length: 64 }),
    openDate: varchar('open_date', { length: 10 }).notNull(),
    maturityDate: varchar('maturity_date', { length: 10 }).notNull(),
    settledDate: varchar('settled_date', { length: 10 }),
    settlementRate: numeric('settlement_rate', { precision: 18, scale: 8 }),
    settlementBaseMinor: bigint('settlement_base_minor', { mode: 'bigint' }),
    status: varchar('status', { length: 24 }).notNull().default('open'),
    journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
    settlementJournalEntryId: uuid('settlement_journal_entry_id').references(() => journalEntries.id),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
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
    voucherNo: varchar('voucher_no', { length: 64 }).notNull().default('LND-INIT'),
    reference: varchar('reference', { length: 64 }).notNull(),
    shipmentRef: varchar('shipment_ref', { length: 64 }),
    date: varchar('date', { length: 10 }).notNull(),
    allocationMethod: varchar('allocation_method', { length: 24 }).notNull().default('by_value'),
    totalChargesMinor: bigint('total_charges_minor', { mode: 'bigint' }).notNull(),
    capitalizedMinor: bigint('capitalized_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    cogsCatchupMinor: bigint('cogs_catchup_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    targetCostLayerIds: jsonb('target_cost_layer_ids').$type<string[]>().notNull(),
    allocationsJson: jsonb('allocations_json').$type<LandedCostAllocationJson[]>().notNull().default(sql`'[]'::jsonb`),
    chargesBreakdownJson: jsonb('charges_breakdown_json').$type<Record<string, string>>(),
    creditAccountId: uuid('credit_account_id').references(() => accounts.id),
    supplierId: uuid('supplier_id').references(() => suppliers.id),
    lcId: uuid('lc_id').references(() => lettersOfCredit.id),
    journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_landed_costs_org').on(t.organizationId, t.date),
    uniqueIndex('uq_landed_costs_org_voucher').on(t.organizationId, t.voucherNo),
  ]
);
