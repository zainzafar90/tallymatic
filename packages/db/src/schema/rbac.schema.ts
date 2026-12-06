import {
  boolean,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organization.schema';

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: varchar('email', { length: 255 }).notNull(),
    emailVerified: boolean('email_verified').notNull().default(false),
    name: varchar('name', { length: 200 }).notNull(),
    image: text('image'),
    phone: varchar('phone', { length: 40 }),
    passwordHash: text('password_hash'),
    twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
    preferredLens: varchar('preferred_lens', { length: 20 }).notNull().default('khata'),
    preferredLocale: varchar('preferred_locale', { length: 8 }).notNull().default('en'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_users_email').on(t.email)]
);

export const roles = pgTable(
  'roles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 100 }).notNull(),
    description: text('description'),
    isSystemTemplate: boolean('is_system_template').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_roles_org_name').on(t.organizationId, t.name)]
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionGroup: varchar('permission_group', { length: 64 }).notNull(),
    resourceKey: varchar('resource_key', { length: 80 }).notNull(),
    actionsJson: jsonb('actions_json').$type<string[]>().notNull(),
  },
  (t) => [uniqueIndex('uq_role_permissions_scope').on(t.roleId, t.resourceKey)]
);

export const orgMemberPolicies = pgTable(
  'org_member_policies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id),
    /* Default false for least-privilege RBAC */
    isOrgAdmin: boolean('is_org_admin').notNull().default(false),
    allowedBranchIds: jsonb('allowed_branch_ids').$type<string[]>(),
    allowedBankAccountIds: jsonb('allowed_bank_account_ids').$type<string[]>(),
    allowedTeamMemberIds: jsonb('allowed_team_member_ids').$type<string[]>(),
    ipAllowlist: jsonb('ip_allowlist').$type<string[]>(),
    lockMode: varchar('lock_mode', { length: 24 }).notNull().default('none'),
    fixedLockDate: varchar('fixed_lock_date', { length: 10 }),
    rollingUnlockDays: integer('rolling_unlock_days').notNull().default(0),
    fixedSaleRate: boolean('fixed_sale_rate').notNull().default(false),
    fixedDiscount: boolean('fixed_discount').notNull().default(false),
    fixedGstSales: boolean('fixed_gst_sales').notNull().default(true),
    fixedGstBills: boolean('fixed_gst_bills').notNull().default(true),
    restrictAboveCreditLimit: boolean('restrict_above_credit_limit').notNull().default(false),
    showLastPurchasePrice: boolean('show_last_purchase_price').notNull().default(false),
    hideCostAndMargin: boolean('hide_cost_and_margin').notNull().default(false),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('uq_org_member_policies_org_user').on(t.organizationId, t.userId)]
);
