import { sql } from 'drizzle-orm';
import {
  bigint,
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { accounts } from './ledger.schema';
import { organizations } from './organization.schema';

/* Off-ledger until cleared; cleared posts SR or VP */
export const postDatedCheques = pgTable(
  'post_dated_cheques',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    direction: varchar('direction', { length: 8 }).notNull(),
    partyType: varchar('party_type', { length: 16 }).notNull(),
    partyId: uuid('party_id').notNull(),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => accounts.id),
    issuingBankName: varchar('issuing_bank_name', { length: 120 }).notNull(),
    chequeNumber: varchar('cheque_number', { length: 64 }).notNull(),
    chequeDate: varchar('cheque_date', { length: 10 }).notNull(),
    depositDate: varchar('deposit_date', { length: 10 }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('received'),
    clearedSettlementId: uuid('cleared_settlement_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_pdc_org_status').on(t.organizationId, t.status, t.depositDate)]
);

export const chequeBooks = pgTable(
  'cheque_books',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => accounts.id),
    bookNumber: varchar('book_number', { length: 64 }).notNull(),
    prefix: varchar('prefix', { length: 24 }).default(''),
    startNumber: integer('start_number').notNull(),
    endNumber: integer('end_number').notNull(),
    nextNumber: integer('next_number').notNull(),
    lowLeafAlert: integer('low_leaf_alert').notNull().default(5),
    status: varchar('status', { length: 20 }).notNull().default('active'),
  },
  (t) => [index('idx_cheque_books_org').on(t.organizationId)]
);

export const bankReconciliations = pgTable(
  'bank_reconciliations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    bankAccountId: uuid('bank_account_id')
      .notNull()
      .references(() => accounts.id),
    statementDate: varchar('statement_date', { length: 10 }).notNull(),
    currencyCode: varchar('currency_code', { length: 3 }).notNull().default('PKR'),
    statementBalanceTxnMinor: bigint('statement_balance_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    bookBalanceTxnMinor: bigint('book_balance_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    differenceTxnMinor: bigint('difference_txn_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    statementBalanceMinor: bigint('statement_balance_minor', { mode: 'bigint' }).notNull(),
    bookBalanceMinor: bigint('book_balance_minor', { mode: 'bigint' }).notNull(),
    differenceMinor: bigint('difference_minor', { mode: 'bigint' }).notNull(),
    reconciledLineIds: jsonb('reconciled_line_ids').$type<string[]>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('idx_bank_rec_org').on(t.organizationId, t.bankAccountId)]
);
