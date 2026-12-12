import { and, asc, eq, gt, inArray, lte } from 'drizzle-orm';
import {
  invoiceUnitSlices,
  supplierBills,
  supplierPayments,
  suppliers,
  type accounts,
  type businessUnits,
  type postDatedCheques,
  type TezAccountTx,
} from '@tezaccount/db';
import type { TrancheAllocationMode } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import {
  applySupplierPaymentPlansTx,
  buildSupplierPaymentJournalLines,
  buildSupplierPaymentPlan,
  type PlannedBillAllocation,
} from '../purchases/supplier-payment-plan.js';

export function groupSlicesByDocument(
  rows: Array<typeof invoiceUnitSlices.$inferSelect>
): Map<string, Array<typeof invoiceUnitSlices.$inferSelect>> {
  const map = new Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>();

  for (const row of rows) {
    const list = map.get(row.documentId) ?? [];

    list.push(row);
    map.set(row.documentId, list);
  }

  return map;
}

export async function settleClearedPdcpInTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    branchId: string;
    actorId?: string;
    pdc: typeof postDatedCheques.$inferSelect;
    bankAccount: typeof accounts.$inferSelect;
    unitById: Map<string, typeof businessUnits.$inferSelect>;
    clearDate: string;
    allocationMode: TrancheAllocationMode;
  }
): Promise<{ settlementId: string; voucherNo: string }> {
  const { baseCurrency } = await resolveOrgBaseCurrencyTx(tx, params.organizationId);

  /* Lock supplier before bills */
  await tx
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(and(eq(suppliers.id, params.pdc.partyId), eq(suppliers.organizationId, params.organizationId)))
    .for('no key update');
  const openBills = await tx
    .select()
    .from(supplierBills)
    .where(
      and(
        eq(supplierBills.supplierId, params.pdc.partyId),
        eq(supplierBills.docType, 'VI'),
        eq(supplierBills.currencyCode, baseCurrency),
        lte(supplierBills.billDate, params.clearDate),
        gt(supplierBills.balanceDueMinor, 0n)
      )
    )
    .orderBy(asc(supplierBills.billDate), asc(supplierBills.id))
    .for('update');
  const mode = params.allocationMode === 'manual' ? 'pro_rata' : params.allocationMode;
  let slicesByBill = new Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>();
  let planned: PlannedBillAllocation[] = [];
  let unallocatedMinor = params.pdc.amountMinor;

  if (openBills.length > 0) {
    const billSlices = await tx
      .select()
      .from(invoiceUnitSlices)
      .where(
        and(
          eq(invoiceUnitSlices.documentType, 'VI'),
          inArray(invoiceUnitSlices.documentId, openBills.map((b) => b.id))
        )
      )
      .orderBy(asc(invoiceUnitSlices.id))
      .for('update');

    slicesByBill = groupSlicesByDocument(billSlices);
    const planRes = await buildSupplierPaymentPlan(tx, params.clearDate, {
      targetBills: openBills,
      slicesByBill,
      unitById: params.unitById,
      totalSettledMinor: params.pdc.amountMinor,
      allocationMode: mode,
    });

    planned = planRes.planned;
    unallocatedMinor = planRes.unallocatedMinor;
  }

  const voucherNo = await nextDocumentNumberTx(tx, params.organizationId, params.branchId, 'VP');
  const journal = await postJournalInTx(tx, {
    organizationId: params.organizationId,
    branchId: params.branchId,
    actorId: params.actorId,
    voucherType: 'VP',
    voucherNo,
    entryDate: params.clearDate,
    reference: params.pdc.chequeNumber,
    memo: `Supplier PDC Cleared ${params.pdc.chequeNumber}`,
    lines: buildSupplierPaymentJournalLines({
      voucherNo,
      paymentDate: params.clearDate,
      supplierId: params.pdc.partyId,
      bankCode: params.bankAccount.code,
      cashMinor: params.pdc.amountMinor,
      whtMinor: 0n,
      unallocatedMinor,
      planned,
    }),
  });
  const [payment] = await tx
    .insert(supplierPayments)
    .values({
      organizationId: params.organizationId,
      docType: 'VP',
      voucherNo,
      supplierId: params.pdc.partyId,
      paymentDate: params.clearDate,
      currencyCode: baseCurrency,
      exchangeRate: '1.00000000',
      bankAccountId: params.bankAccount.id,
      cashAmountTxnMinor: params.pdc.amountMinor,
      whtAmountTxnMinor: 0n,
      totalSettledTxnMinor: params.pdc.amountMinor,
      unallocatedTxnMinor: unallocatedMinor,
      realizedFxGainLossMinor: 0n,
      cashAmountMinor: params.pdc.amountMinor,
      whtAmountMinor: 0n,
      totalSettledMinor: params.pdc.amountMinor,
      unallocatedMinor,
      journalEntryId: journal.id,
    })
    .returning();

  if (!payment) {
    throw new DomainError('Failed to persist PDC supplier payment', 500, 'SUPPLIER_PAYMENT_FAILED');
  }

  if (planned.length > 0) {
    await applySupplierPaymentPlansTx(tx, {
      organizationId: params.organizationId,
      paymentDate: params.clearDate,
      voucherNo,
      journalId: journal.id,
      paymentId: payment.id,
      bankAccountId: params.bankAccount.id,
      whtMinor: 0n,
      unallocatedMinor,
      allocationMode: mode,
      planned,
      slicesByBill,
    });
  }

  return { settlementId: payment.id, voucherNo };
}
