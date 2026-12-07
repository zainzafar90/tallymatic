import {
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

export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 200 }).notNull(),
    slug: varchar('slug', { length: 120 }).notNull(),
    legalName: varchar('legal_name', { length: 255 }),
    ntn: varchar('ntn', { length: 40 }),
    stn: varchar('stn', { length: 40 }),
    address: text('address'),
    phone: varchar('phone', { length: 40 }),
    email: varchar('email', { length: 160 }),
    logoUrl: text('logo_url'),
    baseCurrency: varchar('base_currency', { length: 3 }).notNull().default('PKR'),
    timezone: varchar('timezone', { length: 64 }).notNull().default('Asia/Karachi'),
    fiscalYearEndMmdd: varchar('fiscal_year_end_mmdd', { length: 5 }).notNull().default('06-30'),
    fiscalMode: varchar('fiscal_mode', { length: 20 }).notNull().default('off'),
    fbrPosId: varchar('fbr_pos_id', { length: 64 }),
    businessUnitLabel: varchar('business_unit_label', { length: 60 }).notNull().default('Business Unit'),
    trancheDefaultMode: varchar('tranche_default_mode', { length: 32 }).notNull().default('pro_rata'),
    lateClaimSurplusMode: varchar('late_claim_surplus_mode', { length: 40 })
      .notNull()
      .default('cross_offset_with_clearing'),
    commissionTaxBasis: varchar('commission_tax_basis', { length: 16 }).notNull().default('ex_tax'),
    defaultLocale: varchar('default_locale', { length: 8 }).notNull().default('en'),
    status: varchar('status', { length: 24 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_organizations_slug').on(t.slug)]
);

export const branches = pgTable(
  'branches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 32 }).notNull(),
    name: varchar('name', { length: 160 }).notNull(),
    address: text('address'),
    phone: varchar('phone', { length: 40 }),
    isDefault: boolean('is_default').notNull().default(false),
    posDefaultsJson: jsonb('pos_defaults_json').$type<{
      defaultCustomerId?: string;
      defaultTaxRateId?: string;
      defaultBankAccountId?: string;
      defaultPaymentMode?: string;
      defaultWarehouseId?: string;
    }>(),
    status: varchar('status', { length: 24 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_branches_org').on(t.organizationId),
    uniqueIndex('uq_branches_org_code').on(t.organizationId, t.code),
  ]
);
