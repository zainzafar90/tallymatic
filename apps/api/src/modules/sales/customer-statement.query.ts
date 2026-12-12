import { and, asc, eq, gt, notInArray, sql } from 'drizzle-orm';
import {
  businessUnits,
  customers,
  invoiceUnitSlices,
  salesInvoices,
  withTenantTx,
  type TezAccountDb,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { NotFoundError } from '../../infra/errors.js';
import { queryPartyStatementFromLedgerTx } from '../ledger/party-ledger.query.js';
import { loadOrgLetterheadTx } from '../pdf/pdf-letterhead.query.js';
import { loadStatementItemsTx } from './sales-statement-items.helper.js';

async function currentOpenByUnitTx(tx: TezAccountTx, organizationId: string, customerId: string) {
  const rows = await tx.select({
    unitId: businessUnits.id,
    unitName: businessUnits.name,
    remaining: sql<string>`SUM(${invoiceUnitSlices.remainingAmountMinor})::text`,
  })
    .from(salesInvoices)
    .innerJoin(invoiceUnitSlices, eq(invoiceUnitSlices.documentId, salesInvoices.id))
    .innerJoin(businessUnits, eq(businessUnits.id, invoiceUnitSlices.businessUnitId))
    .where(and(
      eq(salesInvoices.organizationId, organizationId),
      eq(salesInvoices.customerId, customerId),
      eq(salesInvoices.docType, 'SI'),
      notInArray(salesInvoices.status, ['voided', 'draft']),
      eq(invoiceUnitSlices.organizationId, organizationId),
      eq(invoiceUnitSlices.documentType, 'SI'),
      gt(invoiceUnitSlices.remainingAmountMinor, 0n),
      eq(businessUnits.organizationId, organizationId)
    ))
    .groupBy(businessUnits.id, businessUnits.name)
    .orderBy(asc(businessUnits.name), asc(businessUnits.id));

  return rows.map(row => ({ unitId: row.unitId, unitName: row.unitName, remaining: minorToNumber(BigInt(row.remaining)) }));
}

export async function getCustomerStatement(
  db: TezAccountDb,
  organizationId: string,
  customerId: string,
  dateRange?: { fromDate?: string; toDate?: string; detailed?: boolean; includeClaimItems?: boolean; includeReturns?: boolean }
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const org = await loadOrgLetterheadTx(tx, organizationId);
      const [cust] = await tx.select().from(customers)
        .where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId))).limit(1);

      if (!cust) {
        throw new NotFoundError('Customer not found');
      }

      const ledger = await queryPartyStatementFromLedgerTx(tx, organizationId, 'customer', customerId, dateRange);
      const openByUnit = dateRange?.toDate ? [] : await currentOpenByUnitTx(tx, organizationId, customerId);
      const itemsByJournal = dateRange?.detailed
        ? await loadStatementItemsTx(tx, organizationId, customerId, ledger.rows, Boolean(dateRange.includeClaimItems), dateRange.includeReturns)
        : undefined;

      return {
        org,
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
          items: itemsByJournal ? itemsByJournal.get(r.journalId) ?? [] : undefined,
        })),
        openByUnit,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
