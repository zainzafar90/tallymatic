import { boolean, integer, pgTable, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { organizations } from './organization.schema';

export const plans = pgTable(
  'plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: varchar('code', { length: 64 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    monthlyPriceMinor: integer('monthly_price_minor').notNull().default(0),
    annualPriceMinor: integer('annual_price_minor').notNull().default(0),
    maxUsers: integer('max_users').notNull().default(1),
    maxLocations: integer('max_locations').notNull().default(1),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [uniqueIndex('uq_plans_code').on(t.code)]
);

export const planEntitlements = pgTable(
  'plan_entitlements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'cascade' }),
    featureKey: varchar('feature_key', { length: 80 }).notNull(),
    enabled: boolean('enabled').notNull().default(true),
    limitValue: integer('limit_value'),
  },
  (t) => [uniqueIndex('uq_plan_entitlements').on(t.planId, t.featureKey)]
);

export const orgSubscriptions = pgTable(
  'org_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id),
    status: varchar('status', { length: 24 }).notNull().default('active'),
    billingCycle: varchar('billing_cycle', { length: 16 }).notNull().default('monthly'),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_org_subscriptions_org').on(t.organizationId)]
);

export const orgAddons = pgTable(
  'org_addons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    addonKey: varchar('addon_key', { length: 80 }).notNull(),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_org_addons').on(t.organizationId, t.addonKey)]
);
