import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  businessUnits,
  invoiceUnitSlices,
  organizations,
  supplierBills,
  supplierPayments,
  suppliers,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { NotFoundError } from '../../infra/errors.js';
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
      const [[org], [sup], billRows, payRows, unitRows] = await Promise.all([
        tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        tx.select().from(suppliers).where(and(eq(suppliers.id, supplierId), eq(suppliers.organizationId, organizationId))).limit(1),
        tx.select().from(supplierBills).where(and(eq(supplierBills.supplierId, supplierId), eq(supplierBills.organizationId, organizationId))).orderBy(asc(supplierBills.billDate), asc(supplierBills.createdAt)),
        tx.select().from(supplierPayments).where(and(eq(supplierPayments.supplierId, supplierId), eq(supplierPayments.organizationId, organizationId))).orderBy(asc(supplierPayments.paymentDate), asc(supplierPayments.createdAt)),
        tx.select({ id: businessUnits.id, name: businessUnits.name }).from(businessUnits).where(eq(businessUnits.organizationId, organizationId)),
      ]);

      if (!sup) {
        throw new NotFoundError('Supplier not found');
      }

      const activeBillIds = billRows.filter((b) => b.docType === 'VI' && b.status !== 'voided' && b.status !== 'draft').map((b) => b.id);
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

      const txns: Array<{ date: string; sortKey: string; docType: string; details: string; voucherNo: string; debitMinor: bigint; creditMinor: bigint }> = [];

      for (const b of billRows) {
        if (b.status === 'voided' || b.status === 'draft') {
          continue;
        }

        const isCredit = b.docType === 'VC';

        txns.push({
          date: b.billDate, sortKey: `${b.billDate}|${b.createdAt.toISOString()}|1`, docType: b.docType,
          details: isCredit ? 'Supplier Credit / Return' : 'Supplier Bill', voucherNo: b.billNumber,
          debitMinor: isCredit ? b.totalMinor : 0n, creditMinor: isCredit ? 0n : b.totalMinor,
        });
      }

      for (const p of payRows) {
        txns.push({
          date: p.paymentDate, sortKey: `${p.paymentDate}|${p.createdAt.toISOString()}|2`, docType: p.docType,
          details: p.whtAmountMinor > 0n ? 'Supplier Payment (incl. WHT)' : 'Supplier Payment',
          voucherNo: p.voucherNo, debitMinor: p.totalSettledMinor, creditMinor: 0n,
        });
      }

      txns.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

      let bfMinor = 0n;
      let runMinor = 0n;
      let totDr = 0n;
      let totCr = 0n;
      const rows: Array<{ date: string; docType: string; details: string; reference: string; voucherNo: string; debit: number; credit: number; balance: number }> = [];

      for (const t of txns) {
        if (dateRange?.fromDate && t.date < dateRange.fromDate) {
          bfMinor += t.creditMinor - t.debitMinor;
          runMinor = bfMinor;
          continue;
        }

        if (dateRange?.toDate && t.date > dateRange.toDate) {
          continue;
        }

        runMinor += t.creditMinor - t.debitMinor;
        totDr += t.debitMinor;
        totCr += t.creditMinor;
        rows.push({
          date: t.date, docType: t.docType, details: t.details, reference: '', voucherNo: t.voucherNo,
          debit: minorToNumber(t.debitMinor), credit: minorToNumber(t.creditMinor), balance: minorToNumber(runMinor),
        });
      }

      return {
        org: mapOrgLetterhead(org),
        fromDate: dateRange?.fromDate ?? null,
        toDate: dateRange?.toDate ?? null,
        supplier: { id: sup.id, accountNumber: sup.accountNumber, name: sup.businessName, phone: sup.phone ?? '', termDays: sup.termDays },
        broughtForward: minorToNumber(bfMinor),
        totalDebit: minorToNumber(totDr),
        totalCredit: minorToNumber(totCr),
        closingBalance: minorToNumber(runMinor),
        openByUnit: [...openByUnitMap.entries()].map(([unitId, amt]) => ({ unitId, unitName: unitById.get(unitId) ?? 'General', remaining: minorToNumber(amt) })),
        rows,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
