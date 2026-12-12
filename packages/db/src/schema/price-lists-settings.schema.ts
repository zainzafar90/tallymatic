import type { BarcodeTemplate, DocumentPreferences, PrintTemplate } from '@tezaccount/shared';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { businessUnits } from './business-unit.schema';
import { accounts } from './ledger.schema';
import { organizations } from './organization.schema';
import { customers } from './party.schema';
import { products } from './product.schema';
import { supplierBills } from './purchase.schema';

export interface SmartModulesConfig {
  divisions: boolean;
  warranty: boolean;
  priceLists: boolean;
  chequePrinting: boolean;
  workforce: boolean;
  pos: boolean;
  projects: boolean;
  manufacturing: boolean;
  fixedAssets: boolean;
  fx: boolean;
  quotations: boolean;
  orders: boolean;
  purchaseOrders: boolean;
  pdc: boolean;
}

export interface SmartPreferencesConfig extends Partial<DocumentPreferences> {
  printTemplates?: PrintTemplate[];
  barcodeTemplates?: BarcodeTemplate[];
  defaultInvoiceTemplate: 'mini' | 'urdu' | 'a4_en';
  warnOnOversale: boolean;
  roundOffSales: boolean;
  dateFormat: 'dd-mm-yyyy' | 'dd/mm/yyyy' | 'yyyy-mm-dd';
  zeroCreditLimitPolicy?: 'unlimited' | 'block_credit';
  allowPosCreditSales?: boolean;
}

export const priceLists = pgTable(
  'price_lists',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description'),
    isDefault: boolean('is_default').notNull().default(false),
    status: varchar('status', { length: 24 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_price_lists_org_name').on(t.organizationId, t.name),
    uniqueIndex('uq_price_lists_active_default').on(t.organizationId).where(sql`${t.isDefault} AND ${t.status} = 'active'`),
  ]
);

export const priceListItems = pgTable(
  'price_list_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    priceListId: uuid('price_list_id')
      .notNull()
      .references(() => priceLists.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    customPriceMinor: bigint('custom_price_minor', { mode: 'bigint' }).notNull(),
    overrideDiscounts: boolean('override_discounts').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_pli_org_list_prod').on(t.organizationId, t.priceListId, t.productId),
    index('idx_pli_list').on(t.organizationId, t.priceListId),
  ]
);

export const priceListCustomers = pgTable(
  'price_list_customers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    priceListId: uuid('price_list_id')
      .notNull()
      .references(() => priceLists.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_plc_org_customer').on(t.organizationId, t.customerId),
    index('idx_plc_list').on(t.organizationId, t.priceListId),
  ]
);

export const orgSmartSettings = pgTable(
  'org_smart_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    modulesJson: jsonb('modules_json').$type<SmartModulesConfig>().notNull(),
    preferencesJson: jsonb('preferences_json').$type<SmartPreferencesConfig>().notNull(),
    favouriteReportsJson: jsonb('favourite_reports_json').$type<string[]>().notNull().default([]),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_org_smart_settings_org').on(t.organizationId)]
);

export const supplierBillExpenseLines = pgTable(
  'supplier_bill_expense_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    billId: uuid('bill_id')
      .notNull()
      .references(() => supplierBills.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    businessUnitId: uuid('business_unit_id')
      .notNull()
      .references(() => businessUnits.id),
    description: varchar('description', { length: 240 }).notNull(),
    lineRole: varchar('line_role', { length: 32 }).notNull().default('expense'),
    shipmentRef: varchar('shipment_ref', { length: 64 }),
    amountTxnMinor: bigint('amount_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    taxTxnMinor: bigint('tax_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    taxMinor: bigint('tax_minor', { mode: 'bigint' }).notNull().default(sql`0`),
  },
  (t) => [index('idx_sbel_bill').on(t.organizationId, t.billId)]
);
