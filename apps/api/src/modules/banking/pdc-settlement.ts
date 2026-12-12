import { and, asc, eq, gt, inArray, lte } from 'drizzle-orm';
import {
  accounts,
  businessUnits,
  customers,
  invoiceUnitSlices,
  salesInvoices,
  salesReceipts,
  postDatedCheques,
  type TezAccountTx,
} from '@tezaccount/db';
import type { CreatePdcInput, TrancheAllocationMode } from '@tezaccount/shared';
import { DomainError, StateConflictError } from '../../infra/errors.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { buildTrancheJournalLines } from '../tranches/tranche-journal.js';
import { buildTranchePlan, type PlannedInvoiceAllocation } from '../tranches/tranche-plan.js';
import { applyPlannedSlicesTx } from '../tranches/tranche-slice-writer.js';
import { groupSlicesByDocument, settleClearedPdcpInTx } from './pdc-settlement-ap.js';

export async function assertNotClearedPdcSettlementTx(
  tx: TezAccountTx,
  organizationId: string,
  direction: CreatePdcInput['direction'],
  settlementId: string
) {
  const [linked] = await tx.select({ id: postDatedCheques.id }).from(postDatedCheques).where(and(
    eq(postDatedCheques.organizationId, organizationId),
    eq(postDatedCheques.direction, direction),
    eq(postDatedCheques.status, 'cleared'),
    eq(postDatedCheques.clearedSettlementId, settlementId),
  )).limit(1);

  if (linked) {
    throw new StateConflictError('Cannot void the settlement of a cleared Post-Dated Cheque', 'CLEARED_PDC_SETTLEMENT');
  }
}

export async function settleClearedPdcInTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    actorId?: string;
    pdc: typeof postDatedCheques.$inferSelect;
    clearDate: string;
    allocationMode: TrancheAllocationMode;
  }
): Promise<{ settlementId: string; voucherNo: string }> {
  const defaults = await resolveTenantDefaultsTx(tx, params.organizationId);
  const [acctRows, unitRows] = await Promise.all([
    tx.select().from(accounts),
    tx.select().from(businessUnits),
  ]);
  const bankAccount = acctRows.find((a) => a.id === params.pdc.bankAccountId);

  if (!bankAccount || !bankAccount.isBankOrCash || bankAccount.status !== 'active' || !bankAccount.allowPaymentReceipt) {
    throw new DomainError('PDC bank account is inactive or not payment-enabled', 400, 'INVALID_BANK_NOMINAL');
  }

  const unitById = new Map(unitRows.map((u) => [u.id, u]));

  if (params.pdc.direction === 'PDCP') {
    return settleClearedPdcpInTx(tx, {
      organizationId: params.organizationId,
      branchId: defaults.branchId,
      actorId: params.actorId,
      pdc: params.pdc,
      bankAccount,
      unitById,
      clearDate: params.clearDate,
      allocationMode: params.allocationMode,
    });
  }

  /* Lock customer BEFORE locking invoices to match canonical lock order */
  await tx
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.id, params.pdc.partyId), eq(customers.organizationId, params.organizationId)))
    .for('no key update');

  const openInvoices = await tx
    .select()
    .from(salesInvoices)
    .where(and(
      eq(salesInvoices.customerId, params.pdc.partyId),
      lte(salesInvoices.invoiceDate, params.clearDate),
      gt(salesInvoices.balanceDueMinor, 0n)
    ))
    .orderBy(asc(salesInvoices.invoiceDate), asc(salesInvoices.id))
    .for('update');
  const mode = params.allocationMode === 'manual' ? 'pro_rata' : params.allocationMode;
  let invoiceSlicesMap = new Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>();
  let plans: PlannedInvoiceAllocation[] = [];
  let unallocatedMinor = params.pdc.amountMinor;

  if (openInvoices.length > 0) {
    const slices = await tx
      .select()
      .from(invoiceUnitSlices)
      .where(
        and(
          eq(invoiceUnitSlices.documentType, 'SI'),
          inArray(invoiceUnitSlices.documentId, openInvoices.map((i) => i.id))
        )
      )
      .orderBy(asc(invoiceUnitSlices.id))
      .for('update');

    invoiceSlicesMap = groupSlicesByDocument(slices);
    const plannedRes = await buildTranchePlan(tx, params.clearDate, {
      targetInvoices: openInvoices,
      invoiceSlicesMap,
      unitById,
      totalSettledMinor: params.pdc.amountMinor,
      allocationMode: mode,
    });

    plans = plannedRes.plans;
    unallocatedMinor = plannedRes.unallocatedMinor;
  }

  const voucherNo = await nextDocumentNumberTx(tx, params.organizationId, defaults.branchId, 'SR');
  const journal = await postJournalInTx(tx, {
    organizationId: params.organizationId,
    branchId: defaults.branchId,
    actorId: params.actorId,
    voucherType: 'SR',
    voucherNo,
    entryDate: params.clearDate,
    reference: params.pdc.chequeNumber,
    memo: `PDC Cleared ${params.pdc.chequeNumber}`,
    accountIdMap: new Map(acctRows.map((a) => [a.code, a.id])),
    lines: buildTrancheJournalLines({
      voucherNo,
      paymentDate: params.clearDate,
      customerId: params.pdc.partyId,
      bankCode: bankAccount.code,
      paymentMode: 'cheque',
      cashMinor: params.pdc.amountMinor,
      whtMinor: 0n,
      unallocatedMinor,
      plans,
      unitById,
      accountCodeById: new Map(acctRows.map((a) => [a.id, a.code])),
    }),
  });
  const [receipt] = await tx
    .insert(salesReceipts)
    .values({
      organizationId: params.organizationId,
      branchId: defaults.branchId,
      docType: 'SR',
      voucherNo,
      customerId: params.pdc.partyId,
      receiptDate: params.clearDate,
      bankAccountId: bankAccount.id,
      paymentMode: 'cheque',
      allocationMode: mode,
      cashAmountMinor: params.pdc.amountMinor,
      whtAmountMinor: 0n,
      totalSettledMinor: params.pdc.amountMinor,
      unallocatedMinor,
      journalEntryId: journal.id,
      reference: params.pdc.chequeNumber,
    })
    .returning();

  if (!receipt) {
    throw new DomainError('Failed to persist PDC sales receipt', 500, 'RECEIPT_INSERT_FAILED');
  }

  if (plans.length > 0) {
    await applyPlannedSlicesTx(tx, {
      organizationId: params.organizationId,
      paymentDate: params.clearDate,
      paymentMode: 'cheque',
      allocationMode: mode,
      bankAccountId: bankAccount.id,
      whtMinor: 0n,
      unallocatedMinor,
      receiptId: receipt.id,
      voucherNo,
      journalId: journal.id,
      plans,
      invoiceSlicesMap,
      unitById,
    });
  }

  return { settlementId: receipt.id, voucherNo };
}
