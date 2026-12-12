import { withTenantTx, type TezAccountDb } from '@tezaccount/db';
import type { DocumentDraftRef } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { consumeDocumentDraftTx, draftFingerprint, draftPostingKey } from '../drafts/document-draft.service.js';
import { recordTranchePaymentInTx, type RecordTrancheCommand } from './tranche-payment-tx.js';

export type { RecordTrancheCommand } from './tranche-payment-tx.js';

export async function recordTranchePayment(db: TezAccountDb, input: RecordTrancheCommand & { draft?: DocumentDraftRef }) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { result, statusCode, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId,
      scope: 'tranche_payment',
      idempotencyKey: draftPostingKey(input),
      requestPayload: {
        draft: draftFingerprint(input),
        holdAsAdvance: input.holdAsAdvance || undefined,
        branchId: input.branchId ?? null,
        customerId: input.customerId,
        invoiceId: input.invoiceId ?? null,
        invoiceAllocations: input.invoiceAllocations ?? null,
        paymentDate: input.paymentDate,
        amountMajor: input.amountMajor ?? null,
        amountMinor: input.amountMinor ?? null,
        whtMajor: input.whtMajor ?? null,
        whtMinor: input.whtMinor ?? null,
        paymentMode: input.paymentMode,
        allocationMode: input.allocationMode,
        bankAccountCode: input.bankAccountCode ?? NOMINAL_CODES.CASH_ON_HAND,
        manualSplits: input.manualSplits ?? null,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
      },
      statusCode: 201,
      execute: async () => {
        if (input.paymentDate > todayIsoDate()) {
          throw new DomainError(
            'Payment date cannot be in the future; record a Post-Dated Cheque (PDC) for future-dated cheques',
            400,
            'FUTURE_PAYMENT_DATE'
          );
        }

        await consumeDocumentDraftTx(tx, input, 'receipt');

        return recordTranchePaymentInTx(tx, input);
      },
    });

    return { receipt: { id: result.receiptId }, voucherNo: result.voucherNo, statusCode, replayed };
  });
}
