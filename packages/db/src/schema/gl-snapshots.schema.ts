import { sql } from 'drizzle-orm';
import {
  bigint,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { accounts } from './ledger.schema';
import { organizations } from './organization.schema';

export const accountMonthEpochs = pgTable(
  'account_month_epochs',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    yearMonth: text('year_month').notNull(),
    epoch: bigint('epoch', { mode: 'bigint' }).notNull().default(sql`1`),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.yearMonth] })]
);

export const accountMonthSnapshotManifests = pgTable(
  'account_month_snapshot_manifests',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    yearMonth: text('year_month').notNull(),
    builtEpoch: bigint('built_epoch', { mode: 'bigint' }).notNull(),
    rowCount: integer('row_count').notNull().default(0),
    builtAt: timestamp('built_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.yearMonth] })]
);

export const accountMonthlySnapshots = pgTable(
  'account_monthly_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    yearMonth: text('year_month').notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    businessUnitId: uuid('business_unit_id'),
    projectId: uuid('project_id'),
    debitBaseMinor: bigint('debit_base_minor', { mode: 'bigint' }).notNull(),
    creditBaseMinor: bigint('credit_base_minor', { mode: 'bigint' }).notNull(),
    lineCount: integer('line_count').notNull(),
    builtEpoch: bigint('built_epoch', { mode: 'bigint' }).notNull(),
  },
  (t) => [
    unique('uq_ams_org_month_dims')
      .on(t.organizationId, t.yearMonth, t.accountId, t.businessUnitId, t.projectId)
      .nullsNotDistinct(),
    index('idx_ams_org_month').on(t.organizationId, t.yearMonth),
  ]
);
