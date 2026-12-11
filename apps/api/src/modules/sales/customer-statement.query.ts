import { and, eq, inArray } from 'drizzle-orm';
import {
  businessUnits,
  customers,
  invoiceUnitSlices,
  organizations,
  salesInvoices,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { NotFoundError } from '../../infra/errors.js';
import { queryPartyStatementFromLedgerTx } from '../ledger/party-ledger.query.js';
import { mapOrgLetterhead } from '../pdf/pdf-core.helper.js';
import { loadStatementInvoiceItemsTx, type StatementLineItemDto } from './sales-statement-items.helper.js';

export async function getCustomerStatement(
  db: TezAccountDb,
  organizationId: string,
  customerId: string,
  dateRange?: { fromDate?: string; toDate?: string; detailed?: boolean }
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [[org], [cust], invRows, unitRows, ledger] = await Promise.all([
        tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        tx.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId))).limit(1),
        tx.select({ id: salesInvoices.id, docType: salesInvoices.docType, status: salesInvoices.status }).from(salesInvoices).where(and(eq(salesInvoices.customerId, customerId), eq(salesInvoices.organizationId, organizationId))),
        tx.select({ id: businessUnits.id, name: businessUnits.name }).from(businessUnits).where(eq(businessUnits.organizationId, organizationId)),
        queryPartyStatementFromLedgerTx(tx, organizationId, 'customer', customerId, dateRange),
      ]);

      if (!cust) {
        throw new NotFoundError('Customer not found');
      }

      const activeInvIds = invRows.filter((i) => i.docType === 'SI' && i.status !== 'voided' && i.status !== 'draft').map((i) => i.id);
      const stmtJournalIds = dateRange?.detailed
        ? ledger.rows.filter((r) => r.docType === 'SI' || r.docType === 'SC').map((r) => r.journalId)
        : [];

      const [sliceRows, itemsByJournal] = await Promise.all([
        activeInvIds.length > 0
          ? tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'SI'), inArray(invoiceUnitSlices.documentId, activeInvIds)))
          : Promise.resolve([]),
        dateRange?.detailed
          ? loadStatementInvoiceItemsTx(tx, organizationId, customerId, stmtJournalIds)
          : Promise.resolve(new Map<string, StatementLineItemDto[]>()),
      ]);

      const unitById = new Map(unitRows.map((u) => [u.id, u.name]));
      const openByUnitMap = new Map<string, bigint>();

      for (const s of sliceRows) {
        if (s.remainingAmountMinor > 0n) {
          openByUnitMap.set(s.businessUnitId, (openByUnitMap.get(s.businessUnitId) ?? 0n) + s.remainingAmountMinor);
        }
      }

      return {
        org: mapOrgLetterhead(org),
        fromDate: dateRange?.fromDate ?? null,
        toDate: dateRange?.toDate ?? null,
        detailed: Boolean(dateRange?.detailed),
        customer: {
          id: cust.id, accountNumber: cust.accountNumber, name: cust.businessName,
          phone: cust.phone ?? '', creditLimit: minorToNumber(cust.creditLimitMinor), termDays: cust.termDays,
        },
        broughtForward: ledger.broughtForward,
        totalDebit: ledger.totalDebit,
        totalCredit: ledger.totalCredit,
        closingBalance: ledger.closingBalance,
        rows: ledger.rows.map((r) => ({
          ...r,
          items: dateRange?.detailed ? (itemsByJournal.get(r.journalId) ?? []) : undefined,
        })),
        openByUnit: [...openByUnitMap.entries()].map(([unitId, amt]) => ({
          unitId, unitName: unitById.get(unitId) ?? 'General', remaining: minorToNumber(amt),
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
