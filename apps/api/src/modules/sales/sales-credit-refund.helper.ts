import { and, eq } from 'drizzle-orm';
import type { JournalLineInput } from '@tezaccount/accounting-core';
import {
  accounts,
  auditLogs,
  interUnitClearingEntries,
  receiptUnitAllocations,
  warehouses,
  type TezAccountTx,
} from '@tezaccount/db';
import type { SalesCreditRefundMode } from '@tezaccount/shared';
import { DomainError, ForbiddenError } from '../../infra/errors.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

export async function resolveBranchQuarantineWarehouseTx(
  tx: TezAccountTx,
  organizationId: string,
  branchId: string,
  fallbackWarehouseId: string
): Promise<string> {
  const [branchQuarWh] = await tx
    .select({ id: warehouses.id })
    .from(warehouses)
    .where(
      and(
        eq(warehouses.organizationId, organizationId),
        eq(warehouses.branchId, branchId),
        eq(warehouses.warehouseType, 'quarantine_claim'),
        eq(warehouses.status, 'active')
      )
    )
    .limit(1);

  return branchQuarWh?.id ?? fallbackWarehouseId;
}

export function resolveCreditRefundDecision(params: {
  requestedMode?: SalesCreditRefundMode;
  isWalkIn: boolean;
  surplusMinor: bigint;
  canPostCashRefund: boolean;
}): SalesCreditRefundMode {
  if (params.requestedMode === 'cash_refund' && params.surplusMinor <= 0n) {
    throw new DomainError(
      'Cash refund is only available when the return exceeds the unpaid balance for the returned division',
      400,
      'CASH_REFUND_REQUIRES_PAID_SURPLUS'
    );
  }

  if (params.isWalkIn && params.surplusMinor > 0n && params.requestedMode === 'credit_khata') {
    throw new DomainError(
      'Walk-in / cash counter returns over the invoice balance must be refunded in cash',
      400,
      'WALKIN_REQUIRES_CASH_REFUND'
    );
  }

  const effectiveMode: SalesCreditRefundMode =
    params.requestedMode ?? (params.isWalkIn && params.surplusMinor > 0n ? 'cash_refund' : 'credit_khata');

  if (effectiveMode === 'cash_refund' && !params.canPostCashRefund) {
    throw new ForbiddenError('Permission "customer_refunds:add" is required to refund cash on a sales return');
  }

  return effectiveMode;
}

export async function postSalesCreditCashRefundTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    branchId: string;
    actorId?: string;
    customerId: string;
    scDocId: string;
    scNumber: string;
    invoiceNumber: string;
    creditDate: string;
    surplusByUnit: Map<string, bigint>;
    surplusMinor: bigint;
    refundBankAccountCode?: string;
    notes?: string;
  }
): Promise<{ refundVoucherNo: string; refundJournalId: string }> {
  const bankCode = params.refundBankAccountCode ?? NOMINAL_CODES.CASH_ON_HAND;
  const [bank] = await tx
    .select()
    .from(accounts)
    .where(and(eq(accounts.organizationId, params.organizationId), eq(accounts.code, bankCode)))
    .limit(1);

  if (!bank || !bank.isBankOrCash || bank.status !== 'active' || !bank.allowPaymentReceipt) {
    throw new DomainError(`Account ${bankCode} is not an active payment bank/cash account`, 400, 'INVALID_BANK_NOMINAL');
  }

  const voucherNo = await nextDocumentNumberTx(tx, params.organizationId, params.branchId, 'RSR', params.creditDate);
  const settledIso = `${params.creditDate}T00:00:00.000Z`;
  const journalLines: JournalLineInput[] = [];
  const sourceUnitDebits: Record<string, string> = {};
  const unitShares: Array<{ unitId: string; amountMinor: bigint }> = [];

  for (const [unitId, amt] of params.surplusByUnit.entries()) {
    if (amt <= 0n) {
      continue;
    }

    sourceUnitDebits[unitId] = amt.toString();
    unitShares.push({ unitId, amountMinor: amt });
    journalLines.push(
      {
        accountCode: NOMINAL_CODES.DEBTORS,
        description: `${voucherNo} return cash refund (${params.scNumber})`,
        debitBaseMinor: amt,
        creditBaseMinor: 0n,
        businessUnitId: unitId,
        partyType: 'customer',
        partyId: params.customerId,
        cashSettledAt: settledIso,
      },
      {
        accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING,
        description: `${voucherNo} shared till return refund clearing`,
        debitBaseMinor: 0n,
        creditBaseMinor: amt,
        businessUnitId: unitId,
        partyType: 'customer',
        partyId: params.customerId,
        cashSettledAt: settledIso,
      }
    );
  }

  journalLines.push(
    {
      accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING,
      description: `${voucherNo} shared till return refund offset`,
      debitBaseMinor: params.surplusMinor,
      creditBaseMinor: 0n,
      partyType: 'customer',
      partyId: params.customerId,
      cashSettledAt: settledIso,
    },
    {
      accountCode: bank.code,
      description: `${voucherNo} return cash payout (${params.scNumber})`,
      debitBaseMinor: 0n,
      creditBaseMinor: params.surplusMinor,
      partyType: 'customer',
      partyId: params.customerId,
      cashSettledAt: settledIso,
    }
  );

  const refundJournal = await postJournalInTx(tx, {
    organizationId: params.organizationId,
    branchId: params.branchId,
    actorId: params.actorId,
    voucherType: 'RSR',
    voucherNo,
    entryDate: params.creditDate,
    reference: params.scNumber,
    sourceEntityType: 'sales_credit_refund',
    sourceEntityId: params.scDocId,
    memo: params.notes ? `Sales return cash refund ${voucherNo} (${params.scNumber}): ${params.notes}` : `Sales return cash refund ${voucherNo} (${params.scNumber} / ${params.invoiceNumber})`,
    lines: journalLines,
  });

  for (const share of unitShares) {
    await tx.insert(interUnitClearingEntries).values({
      organizationId: params.organizationId,
      entryDate: params.creditDate,
      reason: 'sales_credit_refund_clearing',
      fromUnitId: share.unitId,
      toUnitId: null,
      amountMinor: share.amountMinor,
      sourceEntityType: 'sales_credit_refund',
      sourceEntityId: params.scDocId,
      journalEntryId: refundJournal.id,
      notes: `${voucherNo} (${params.scNumber})`,
    });

    await tx.insert(receiptUnitAllocations).values({
      organizationId: params.organizationId,
      settlementType: 'RSR_SC',
      settlementId: refundJournal.id,
      documentId: params.scDocId,
      businessUnitId: share.unitId,
      allocationMode: 'pro_rata',
      allocatedAmountMinor: share.amountMinor,
      cashAmountMinor: share.amountMinor,
      cashAccountId: bank.id,
    });
  }

  await tx.insert(auditLogs).values({
    organizationId: params.organizationId,
    actorId: params.actorId,
    eventType: 'refund',
    entityType: 'sales_credit',
    entityId: params.scDocId,
    diffJson: { voucherNo, amountMinor: params.surplusMinor.toString(), sourceUnitDebits },
  });

  return { refundVoucherNo: voucherNo, refundJournalId: refundJournal.id };
}
