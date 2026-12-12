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
import { organizations } from './organization.schema';

export const employees = pgTable(
  'employees',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 32 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    email: varchar('email', { length: 255 }),
    phone: varchar('phone', { length: 40 }),
    commissionEligible: boolean('commission_eligible').notNull().default(false),
    commissionRateBps: integer('commission_rate_bps').notNull().default(0),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_employees_org_code').on(t.organizationId, t.code)]
);

export const salesTargets = pgTable(
  'sales_targets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    periodType: varchar('period_type', { length: 20 }).notNull().default('monthly'),
    startDate: varchar('start_date', { length: 10 }).notNull(),
    endDate: varchar('end_date', { length: 10 }).notNull(),
    revenueTargetMinor: bigint('revenue_target_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    countTarget: integer('count_target').notNull().default(0),
    notes: text('notes'),
    status: varchar('status', { length: 20 }).notNull().default('active'),
  },
  (t) => [index('idx_sales_targets_org_emp').on(t.organizationId, t.employeeId)]
);

export const customers = pgTable(
  'customers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    accountNumber: varchar('account_number', { length: 40 }).notNull(),
    customFields: text('custom_fields').array().notNull().default(sql`'{}'::text[]`),
    businessName: varchar('business_name', { length: 255 }).notNull(),
    searchText: text('search_text').generatedAlwaysAs(
      sql`LOWER(COALESCE(account_number, '') || ' ' || COALESCE(business_name, '') || ' ' || COALESCE(phone, ''))`
    ),
    contactName: varchar('contact_name', { length: 200 }),
    email: varchar('email', { length: 255 }),
    phone: varchar('phone', { length: 40 }),
    mobile: varchar('mobile', { length: 40 }),
    billingAddress: text('billing_address'),
    shippingAddress: text('shipping_address'),
    currencyCode: varchar('currency_code', { length: 3 }).notNull().default('PKR'),
    termDays: integer('term_days').notNull().default(0),
    creditLimitMinor: bigint('credit_limit_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    defaultDiscountBps: integer('default_discount_bps').notNull().default(0),
    salespersonId: uuid('salesperson_id').references(() => employees.id),
    ntn: varchar('ntn', { length: 40 }),
    stn: varchar('stn', { length: 40 }),
    cnic: varchar('cnic', { length: 40 }),
    isTaxFiler: boolean('is_tax_filer').notNull().default(true),
    portalEnabled: boolean('portal_enabled').notNull().default(false),
    liveKhataToken: varchar('live_khata_token', { length: 64 }),
    linkedSupplierId: uuid('linked_supplier_id'),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_customers_org').on(t.organizationId),
    uniqueIndex('uq_customers_org_acct').on(t.organizationId, t.accountNumber),
  ]
);

export const suppliers = pgTable(
  'suppliers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    accountNumber: varchar('account_number', { length: 40 }).notNull(),
    customFields: text('custom_fields').array().notNull().default(sql`'{}'::text[]`),
    businessName: varchar('business_name', { length: 255 }).notNull(),
    searchText: text('search_text').generatedAlwaysAs(
      sql`LOWER(COALESCE(account_number, '') || ' ' || COALESCE(business_name, '') || ' ' || COALESCE(phone, ''))`
    ),
    contactName: varchar('contact_name', { length: 200 }),
    email: varchar('email', { length: 255 }),
    phone: varchar('phone', { length: 40 }),
    mobile: varchar('mobile', { length: 40 }),
    billingAddress: text('billing_address'),
    currencyCode: varchar('currency_code', { length: 3 }).notNull().default('PKR'),
    termDays: integer('term_days').notNull().default(0),
    defaultWhtRateCode: varchar('default_wht_rate_code', { length: 24 }),
    defaultSupplierWarrantyDays: integer('default_supplier_warranty_days'),
    ntn: varchar('ntn', { length: 40 }),
    stn: varchar('stn', { length: 40 }),
    isTaxFiler: boolean('is_tax_filer').notNull().default(true),
    linkedCustomerId: uuid('linked_customer_id'),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_suppliers_org').on(t.organizationId),
    uniqueIndex('uq_suppliers_org_acct').on(t.organizationId, t.accountNumber),
  ]
);
