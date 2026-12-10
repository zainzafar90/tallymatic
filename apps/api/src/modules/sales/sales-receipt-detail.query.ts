import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  accounts,
  businessUnits,
  customers,
  journalLines,
  organizations,
  receiptUnitAllocations,
  salesInvoices,
  salesReceipts,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { NotFoundError } from '../../infra/errors.js';
import { mapOrgLetterhead } from '../pdf/pdf-core.helper.js';

export async function getSalesReceiptDetail(db: TezAccountDb, organizationId: string, receiptId: string) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [[org], [rcp]] = await Promise.all([
        tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        tx.select().from(salesReceipts).where(and(eq(salesReceipts.id, receiptId), eq(salesReceipts.organizationId, organizationId))).limit(1),
      ]);

      if (!rcp) {
        throw new NotFoundError('Sales receipt not found');
      }

      const [[cust], [bank], allocRows, jLines] = await Promise.all([
        tx.select().from(customers).where(and(eq(customers.id, rcp.customerId), eq(customers.organizationId, organizationId))).limit(1),
        tx.select({ code: accounts.code, name: accounts.name }).from(accounts).where(and(eq(accounts.id, rcp.bankAccountId), eq(accounts.organizationId, organizationId))).limit(1),
        tx.select().from(receiptUnitAllocations).where(
          and(eq(receiptUnitAllocations.organizationId, organizationId), eq(receiptUnitAllocations.settlementType, 'SR'), eq(receiptUnitAllocations.settlementId, rcp.id)),
        ),
        rcp.journalEntryId
          ? tx.select().from(journalLines).where(and(eq(journalLines.journalEntryId, rcp.journalEntryId), eq(journalLines.organizationId, organizationId))).orderBy(asc(journalLines.lineNo))
          : Promise.resolve([]),
      ]);

      const invIds = [...new Set(allocRows.map((a) => a.documentId))];
      const unitIds = [...new Set(allocRows.map((a) => a.businessUnitId))];
      const acctIds = [...new Set(jLines.map((jl) => jl.accountId))];

      const [invRows, unitRows, acctRows] = await Promise.all([
        invIds.length > 0 ? tx.select({ id: salesInvoices.id, invoiceNumber: salesInvoices.invoiceNumber }).from(salesInvoices).where(and(eq(salesInvoices.organizationId, organizationId), inArray(salesInvoices.id, invIds))) : Promise.resolve([]),
        unitIds.length > 0 ? tx.select({ id: businessUnits.id, name: businessUnits.name }).from(businessUnits).where(and(eq(businessUnits.organizationId, organizationId), inArray(businessUnits.id, unitIds))) : Promise.resolve([]),
        acctIds.length > 0 ? tx.select({ id: accounts.id, code: accounts.code, name: accounts.name }).from(accounts).where(and(eq(accounts.organizationId, organizationId), inArray(accounts.id, acctIds))) : Promise.resolve([]),
      ]);

      const invById = new Map(invRows.map((i) => [i.id, i.invoiceNumber]));
      const unitById = new Map(unitRows.map((u) => [u.id, u.name]));
      const acctById = new Map(acctRows.map((a) => [a.id, a]));

      return {
        org: mapOrgLetterhead(org),
        receipt: {
          id: rcp.id, voucherNo: rcp.voucherNo, docType: rcp.docType, receiptDate: rcp.receiptDate,
          paymentMode: rcp.paymentMode, allocationMode: rcp.allocationMode,
          bankCode: bank?.code ?? '', bankName: bank?.name ?? 'Cash',
          cashAmount: minorToNumber(rcp.cashAmountMinor), whtAmount: minorToNumber(rcp.whtAmountMinor),
          totalSettled: minorToNumber(rcp.totalSettledMinor), unallocated: minorToNumber(rcp.unallocatedMinor),
          reference: rcp.reference ?? '', notes: rcp.notes ?? '',
        },
        customer: {
          id: cust?.id ?? '', name: cust?.businessName ?? 'Customer', accountNumber: cust?.accountNumber ?? '',
          phone: cust?.phone ?? '', address: cust?.billingAddress ?? '',
        },
        allocations: allocRows.map((a) => ({
          invoiceNumber: invById.get(a.documentId) ?? 'Invoice',
          unitName: unitById.get(a.businessUnitId) ?? 'General',
          allocated: minorToNumber(a.allocatedAmountMinor),
        })),
        journalLines: jLines.map((jl) => {
          const acct = acctById.get(jl.accountId);

          return { code: acct?.code ?? '', account: acct?.name ?? '', description: jl.description ?? '', debit: minorToNumber(jl.debitBaseMinor), credit: minorToNumber(jl.creditBaseMinor) };
        }),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
