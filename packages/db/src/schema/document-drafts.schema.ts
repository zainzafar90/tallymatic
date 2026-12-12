import { boolean, index, integer, jsonb, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { organizations } from './organization.schema';
import { users } from './rbac.schema';

export const documentDrafts = pgTable('document_drafts', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  actorId: uuid('actor_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: varchar('kind', { length: 16 }).notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  template: boolean('template').notNull().default(false),
  revision: integer('revision').notNull().default(1),
  payload: jsonb('payload').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('idx_document_drafts_actor').on(t.organizationId, t.actorId, t.kind, t.updatedAt)]);
