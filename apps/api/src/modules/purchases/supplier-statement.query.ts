import { and, eq, inArray } from 'drizzle-orm';
import {
  businessUnits,
  invoiceUnitSlices,
  organizations,
  supplierBills,
  suppliers,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { CURRENCY_BY_CODE, minorToNumber } from '@tallymatic/shared';
import { NotFoundError } from '../../infra/errors.js';
import { queryPartyStatementFromLedgerTx } from '../ledger/party-ledger.query.js';
import { mapOrgLetterhead } from '../pdf/pdf-core.helper.js';

export async function getSupplierStatement(
  db: TallymaticDb,
  organizationId: string,
  supplierId: string,
  dateRange?: { fromDate?: string; toDate?: string }
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [[org], [sup], billRows, unitRows, ledger] = await Promise.all([
        tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        tx.select().from(suppliers).where(and(eq(suppliers.id, supplierId), eq(suppliers.organizationId, organizationId))).limit(1),
        tx.select({
          id: supplierBills.id,
          docType: supplierBills.docType,
          status: supplierBills.status,
          currencyCode: supplierBills.currencyCode,
          balanceDueMinor: supplierBills.balanceDueMinor,
          balanceDueTxnMinor: supplierBills.balanceDueTxnMinor,
        }).from(supplierBills).where(and(eq(supplierBills.supplierId, supplierId), eq(supplierBills.organizationId, organizationId))),
        tx.select({ id: businessUnits.id, name: businessUnits.name }).from(businessUnits).where(eq(businessUnits.organizationId, organizationId)),
        queryPartyStatementFromLedgerTx(tx, organizationId, 'supplier', supplierId, dateRange),
      ]);

      if (!sup) {
        throw new NotFoundError('Supplier not found');
      }

      const activeBills = billRows.filter((b) => b.docType === 'VI' && b.status !== 'voided' && b.status !== 'draft');
      const activeBillIds = activeBills.map((b) => b.id);
      const sliceRows = activeBillIds.length > 0
        ? await tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'VI'), inArray(invoiceUnitSlices.documentId, activeBillIds)))
        : [];
      const unitById = new Map(unitRows.map((u) => [u.id, u.name]));
      const openByUnitMap = new Map<string, bigint>();

      for (const s of sliceRows) {
        if (s.remainingAmountMinor > 0n) {
          openByUnitMap.set(s.businessUnitId, (openByUnitMap.get(s.businessUnitId) ?? 0n) + s.remainingAmountMinor);
        }
      }

      const openByCcy = new Map<string, { txn: bigint; base: bigint }>();

      for (const b of activeBills) {
        if (b.balanceDueMinor <= 0n && b.balanceDueTxnMinor <= 0n) {
          continue;
        }

        const ccy = b.currencyCode.toUpperCase();
        const prev = openByCcy.get(ccy) ?? { txn: 0n, base: 0n };
        const txnAmt = b.balanceDueTxnMinor > 0n ? b.balanceDueTxnMinor : b.balanceDueMinor;

        openByCcy.set(ccy, { txn: prev.txn + txnAmt, base: prev.base + b.balanceDueMinor });
      }

      return {
        org: mapOrgLetterhead(org),
        fromDate: dateRange?.fromDate ?? null,
        toDate: dateRange?.toDate ?? null,
        supplier: { id: sup.id, accountNumber: sup.accountNumber, name: sup.businessName, phone: sup.phone ?? '', termDays: sup.termDays, currencyCode: sup.currencyCode },
        ...ledger,
        openByUnit: [...openByUnitMap.entries()].map(([unitId, amt]) => ({ unitId, unitName: unitById.get(unitId) ?? 'General', remaining: minorToNumber(amt) })),
        openByCurrency: [...openByCcy.entries()].map(([currencyCode, sums]) => {
          const digits = CURRENCY_BY_CODE.get(currencyCode)?.minorDigits ?? 2;

          return { currencyCode, remainingTxn: minorToNumber(sums.txn, digits), remainingBase: minorToNumber(sums.base) };
        }),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
