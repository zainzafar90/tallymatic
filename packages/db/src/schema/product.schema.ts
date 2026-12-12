import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { businessUnits } from './business-unit.schema';
import { accounts } from './ledger.schema';
import { branches, organizations } from './organization.schema';
import { suppliers } from './party.schema';

export const warehouses = pgTable(
  'warehouses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id),
    code: varchar('code', { length: 32 }).notNull(),
    name: varchar('name', { length: 160 }).notNull(),
    warehouseType: varchar('warehouse_type', { length: 24 }).notNull().default('standard'),
    isDefault: boolean('is_default').notNull().default(false),
    status: varchar('status', { length: 20 }).notNull().default('active'),
  },
  (t) => [uniqueIndex('uq_warehouses_org_code').on(t.organizationId, t.code)]
);

export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id'),
    name: varchar('name', { length: 160 }).notNull(),
    path: varchar('path', { length: 400 }).notNull().default(''),
    depth: smallint('depth').notNull().default(0),
    status: varchar('status', { length: 20 }).notNull().default('active'),
  },
  (t) => [
    index('idx_categories_org_parent').on(t.organizationId, t.parentId),
  ]
);

export const uoms = pgTable(
  'uoms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 24 }).notNull(),
    name: varchar('name', { length: 80 }).notNull(),
  },
  (t) => [uniqueIndex('uq_uoms_org_code').on(t.organizationId, t.code)]
);

export const products = pgTable(
  'products',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 64 }).notNull(),
    customFields: text('custom_fields').array().notNull().default(sql`'{}'::text[]`),
    sku: varchar('sku', { length: 80 }),
    barcode: varchar('barcode', { length: 120 }),
    hsCode: varchar('hs_code', { length: 32 }),
    name: varchar('name', { length: 255 }).notNull(),
    searchText: text('search_text').generatedAlwaysAs(
      sql`LOWER(COALESCE(code, '') || ' ' || COALESCE(name, '') || ' ' || COALESCE(sku, '') || ' ' || COALESCE(barcode, ''))`
    ),
    productType: varchar('product_type', { length: 24 }).notNull().default('stock'),
    categoryId: uuid('category_id').references(() => categories.id),
    defaultBusinessUnitId: uuid('default_business_unit_id').references(() => businessUnits.id),
    baseUomId: uuid('base_uom_id').references(() => uoms.id),
    salePriceMinor: bigint('sale_price_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    purchaseCostMinor: bigint('purchase_cost_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    mrpExTaxMinor: bigint('mrp_ex_tax_minor', { mode: 'bigint' }),
    mrpIncTaxMinor: bigint('mrp_inc_tax_minor', { mode: 'bigint' }),
    itemDiscountBps: integer('item_discount_bps').notNull().default(0),
    lowStockThreshold: integer('low_stock_threshold').notNull().default(0),
    stockAssetAccountId: uuid('stock_asset_account_id').references(() => accounts.id),
    incomeAccountId: uuid('income_account_id').references(() => accounts.id),
    expenseAccountId: uuid('expense_account_id').references(() => accounts.id),
    preferredSupplierId: uuid('preferred_supplier_id').references(() => suppliers.id),
    trackLots: boolean('track_lots').notNull().default(true),
    trackSerials: boolean('track_serials').notNull().default(false),
    trackShelfExpiry: boolean('track_shelf_expiry').notNull().default(false),
    defaultShelfLifeDays: integer('default_shelf_life_days'),
    defaultSupplierWarrantyDays: integer('default_supplier_warranty_days'),
    defaultCustomerWarrantyDays: integer('default_customer_warranty_days'),
    warrantyCapPolicy: varchar('warranty_cap_policy', { length: 32 }).notNull().default('capped_by_supplier'),
    supplierWarrantyBufferDays: integer('supplier_warranty_buffer_days').notNull().default(0),
    replacementWarrantyPolicy: varchar('replacement_warranty_policy', { length: 32 })
      .notNull()
      .default('capped_by_supplier'),
    canSell: boolean('can_sell').notNull().default(true),
    canPurchase: boolean('can_purchase').notNull().default(true),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_products_org_unit').on(t.organizationId, t.defaultBusinessUnitId),
    index('idx_products_org_category').on(t.organizationId, t.categoryId),
    uniqueIndex('uq_products_org_code').on(t.organizationId, t.code),
  ]
);

export const productUoms = pgTable(
  'product_uoms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    uomId: uuid('uom_id')
      .notNull()
      .references(() => uoms.id),
    conversionFactor: numeric('conversion_factor', { precision: 18, scale: 6 }).notNull(),
    salePriceMinor: bigint('sale_price_minor', { mode: 'bigint' }),
  },
  (t) => [uniqueIndex('uq_product_uoms').on(t.productId, t.uomId)]
);
