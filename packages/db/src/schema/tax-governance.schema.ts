import {
  boolean,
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
import { accounts } from './ledger.schema';
import { organizations } from './organization.schema';
import { users } from './rbac.schema';

export const taxRegions = pgTable(
  'tax_regions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 16 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
  },
  (t) => [uniqueIndex('uq_tax_regions_org_code').on(t.organizationId, t.code)]
);

export const taxRates = pgTable(
  'tax_rates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    taxType: varchar('tax_type', { length: 16 }).notNull(),
    regionId: uuid('region_id').references(() => taxRegions.id),
    code: varchar('code', { length: 32 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    rateBps: integer('rate_bps').notNull(),
    additionalRateBps: integer('additional_rate_bps').notNull().default(0),
    appliesToNonFiler: boolean('applies_to_non_filer').notNull().default(false),
    accountId: uuid('account_id').references(() => accounts.id),
    printLabel: varchar('print_label', { length: 80 }),
    status: varchar('status', { length: 20 }).notNull().default('active'),
  },
  (t) => [uniqueIndex('uq_tax_rates_org_type_code').on(t.organizationId, t.taxType, t.code)]
);

export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    entityType: varchar('entity_type', { length: 48 }).notNull(),
    entityId: uuid('entity_id').notNull(),
    requestedBy: uuid('requested_by').references(() => users.id),
    decidedBy: uuid('decided_by').references(() => users.id),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (t) => [index('idx_approvals_org_entity').on(t.organizationId, t.entityType, t.entityId)]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => users.id),
    eventType: varchar('event_type', { length: 32 }).notNull(),
    entityType: varchar('entity_type', { length: 48 }).notNull(),
    entityId: uuid('entity_id'),
    diffJson: jsonb('diff_json'),
    ipAddress: varchar('ip_address', { length: 64 }),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_audit_org_created').on(t.organizationId, t.createdAt)]
);

export const attachments = pgTable(
  'attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    entityType: varchar('entity_type', { length: 48 }).notNull(),
    entityId: uuid('entity_id').notNull(),
    fileName: varchar('file_name', { length: 255 }).notNull(),
    mimeType: varchar('mime_type', { length: 120 }).notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    r2Key: text('r2_key').notNull(),
    uploadedBy: uuid('uploaded_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_attachments_entity').on(t.organizationId, t.entityType, t.entityId)]
);

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 200 }).notNull(),
    description: text('description'),
    assigneeId: uuid('assignee_id').references(() => users.id),
    entityType: varchar('entity_type', { length: 48 }),
    entityId: uuid('entity_id'),
    dueDate: varchar('due_date', { length: 10 }),
    status: varchar('status', { length: 24 }).notNull().default('open'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_tasks_org_status').on(t.organizationId, t.status, t.dueDate)]
);

export const recurringTemplates = pgTable(
  'recurring_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    templateType: varchar('template_type', { length: 24 }).notNull(),
    name: varchar('name', { length: 160 }).notNull(),
    processAsDraft: boolean('process_as_draft').notNull().default(true),
    pattern: varchar('pattern', { length: 20 }).notNull(),
    intervalCount: integer('interval_count').notNull().default(1),
    leadDays: integer('lead_days').notNull().default(0),
    nextRunDate: varchar('next_run_date', { length: 10 }),
    lastRunDate: varchar('last_run_date', { length: 10 }),
    endDate: varchar('end_date', { length: 10 }),
    ordinalWeek: integer('ordinal_week'),
    ordinalWeekday: integer('ordinal_weekday'),
    remainingOccurrences: integer('remaining_occurrences'),
    payloadJson: jsonb('payload_json').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_recur_org_next').on(t.organizationId, t.status, t.nextRunDate)]
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    scope: varchar('scope', { length: 64 }).notNull(),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull(),
    requestHash: varchar('request_hash', { length: 64 }),
    statusCode: integer('status_code').notNull().default(200),
    responseJson: jsonb('response_json').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_idempotency_org_scope_key').on(t.organizationId, t.scope, t.idempotencyKey),
  ]
);
