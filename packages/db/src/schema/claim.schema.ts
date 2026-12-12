import { sql } from 'drizzle-orm';
import {
  bigint,
  index,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { businessUnits } from './business-unit.schema';
import { journalEntries } from './ledger.schema';
import { organizations } from './organization.schema';
import { customers, suppliers } from './party.schema';
import { products } from './product.schema';
import { users } from './rbac.schema';
import { salesInvoiceLines, salesInvoices } from './sales.schema';
import { stockLots } from './stock-lot.schema';

export const claims = pgTable(
  'claims',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    claimNumber: varchar('claim_number', { length: 64 }).notNull(),
    direction: varchar('direction', { length: 24 }).notNull().default('customer_claim'),
    customerId: uuid('customer_id').references(() => customers.id),
    supplierId: uuid('supplier_id').references(() => suppliers.id),
    sourceInvoiceId: uuid('source_invoice_id').references(() => salesInvoices.id),
    sourceInvoiceLineId: uuid('source_invoice_line_id').references(() => salesInvoiceLines.id),
    businessUnitId: uuid('business_unit_id')
      .notNull()
      .references(() => businessUnits.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    lotId: uuid('lot_id').references(() => stockLots.id),
    quarantineLotId: uuid('quarantine_lot_id').references(() => stockLots.id),
    carryingCostMinor: bigint('carrying_cost_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    serialNumber: varchar('serial_number', { length: 120 }),
    claimDate: varchar('claim_date', { length: 10 }).notNull(),
    qtyBase: numeric('qty_base', { precision: 18, scale: 4 }).notNull(),
    resolution: varchar('resolution', { length: 32 }).notNull(),
    supplierRmaOutcome: varchar('supplier_rma_outcome', { length: 32 }),
    customerCreditLeftoverMinor: bigint('customer_credit_leftover_minor', { mode: 'bigint' }),
    cashRefundMinor: bigint('cash_refund_minor', { mode: 'bigint' }),
    surplusMode: varchar('surplus_mode', { length: 40 }).default('cross_offset_with_clearing'),
    approvedAmountMinor: bigint('approved_amount_minor', { mode: 'bigint' }).notNull().default(sql`0`),
    claimStatus: varchar('claim_status', { length: 24 }).notNull().default('logged'),
    warrantyStatusAtClaim: varchar('warranty_status_at_claim', { length: 32 }).notNull(),
    warrantyOverrideBy: uuid('warranty_override_by').references(() => users.id),
    linkedSupplierRmaId: uuid('linked_supplier_rma_id'),
    journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
    photoAttachmentIds: jsonb('photo_attachment_ids').$type<string[]>(),
    reason: text('reason').notNull(),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('uq_claims_org_num').on(t.organizationId, t.claimNumber),
    index('idx_claims_org_status').on(t.organizationId, t.claimStatus, t.direction),
    index('idx_claims_org_source_line').on(t.organizationId, t.sourceInvoiceLineId),
    index('idx_claims_org_unit').on(t.organizationId, t.businessUnitId),
  ]
);
