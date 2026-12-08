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
import { boms, fixedAssets, projects } from './manufacturing-assets.schema';
import { accounts, journalEntries } from './ledger.schema';
import { branches, organizations } from './organization.schema';
import { employees } from './party.schema';
import { products, warehouses } from './product.schema';
import { users } from './rbac.schema';
import { inventoryCostLayers, stockLots } from './stock-lot.schema';
import { recurringTemplates } from './tax-governance.schema';

export interface ConsumedComponentJson {
  productId: string;
  qtyBase: number;
  totalCostMinor: string;
}

export const assemblyJobs = pgTable(
  'assembly_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id),
    jobNumber: varchar('job_number', { length: 64 }).notNull(),
    bomId: uuid('bom_id')
      .notNull()
      .references(() => boms.id),
    finishedProductId: uuid('finished_product_id')
      .notNull()
      .references(() => products.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    businessUnitId: uuid('business_unit_id').references(() => businessUnits.id),
    projectId: uuid('project_id').references(() => projects.id),
    jobDate: varchar('job_date', { length: 10 }).notNull(),
    qtyProducedBase: numeric('qty_produced_base', { precision: 18, scale: 4 }).notNull(),
    actualWastageQtyBase: numeric('actual_wastage_qty_base', { precision: 18, scale: 4 }).notNull().default('0'),
    materialCostMinor: bigint('material_cost_minor', { mode: 'bigint' }).notNull(),
    wastageLossMinor: bigint('wastage_loss_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    laborCostMinor: bigint('labor_cost_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    overheadCostMinor: bigint('overhead_cost_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    totalCostMinor: bigint('total_cost_minor', { mode: 'bigint' }).notNull(),
    unitCostMinor: bigint('unit_cost_minor', { mode: 'bigint' }).notNull(),
    outputLotId: uuid('output_lot_id').references(() => stockLots.id),
    outputCostLayerId: uuid('output_cost_layer_id').references(() => inventoryCostLayers.id),
    journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
    consumedComponentsJson: jsonb('consumed_components_json').$type<ConsumedComponentJson[]>().notNull(),
    status: varchar('status', { length: 24 }).notNull().default('completed'),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_asm_org_job_no').on(t.organizationId, t.jobNumber),
    index('idx_asm_org_date').on(t.organizationId, t.jobDate),
  ]
);

export const depreciationRuns = pgTable(
  'depreciation_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    fixedAssetId: uuid('fixed_asset_id')
      .notNull()
      .references(() => fixedAssets.id),
    periodYm: varchar('period_ym', { length: 7 }).notNull(),
    runDate: varchar('run_date', { length: 10 }).notNull(),
    method: varchar('method', { length: 24 }).notNull(),
    depreciationMinor: bigint('depreciation_minor', { mode: 'bigint' }).notNull(),
    nbvAfterMinor: bigint('nbv_after_minor', { mode: 'bigint' }).notNull(),
    journalEntryId: uuid('journal_entry_id')
      .notNull()
      .references(() => journalEntries.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_deprun_org_asset_period').on(t.organizationId, t.fixedAssetId, t.periodYm),
    index('idx_deprun_org_period').on(t.organizationId, t.periodYm),
  ]
);

export const commissionPayouts = pgTable(
  'commission_payouts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    voucherNo: varchar('voucher_no', { length: 64 }).notNull(),
    periodStart: varchar('period_start', { length: 10 }).notNull(),
    periodEnd: varchar('period_end', { length: 10 }).notNull(),
    salesBasisMinor: bigint('sales_basis_minor', { mode: 'bigint' }).notNull(),
    commissionRateBps: integer('commission_rate_bps').notNull(),
    commissionMinor: bigint('commission_minor', { mode: 'bigint' }).notNull(),
    taxBasis: varchar('tax_basis', { length: 16 }).notNull().default('ex_tax'),
    status: varchar('status', { length: 24 }).notNull().default('accrued'),
    accrualJournalEntryId: uuid('accrual_journal_entry_id').references(() => journalEntries.id),
    payoutJournalEntryId: uuid('payout_journal_entry_id').references(() => journalEntries.id),
    paidDate: varchar('paid_date', { length: 10 }),
    bankAccountId: uuid('bank_account_id').references(() => accounts.id),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_comm_org_voucher').on(t.organizationId, t.voucherNo),
    index('idx_comm_org_emp').on(t.organizationId, t.employeeId),
  ]
);

export const recurringExecutions = pgTable(
  'recurring_executions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    templateId: uuid('template_id')
      .notNull()
      .references(() => recurringTemplates.id, { onDelete: 'cascade' }),
    scheduledDate: varchar('scheduled_date', { length: 10 }).notNull(),
    executedAt: timestamp('executed_at', { withTimezone: true }),
    status: varchar('status', { length: 24 }).notNull(),
    generatedEntityType: varchar('generated_entity_type', { length: 32 }),
    generatedEntityId: uuid('generated_entity_id'),
    generatedVoucherNo: varchar('generated_voucher_no', { length: 64 }),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_recrexec_org_tpl_date').on(t.organizationId, t.templateId, t.scheduledDate),
    index('idx_recrexec_org_tpl').on(t.organizationId, t.templateId),
  ]
);
