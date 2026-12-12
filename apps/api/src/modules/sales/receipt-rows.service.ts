import { and, asc, eq, inArray } from 'drizzle-orm';
import { auditLogs, customers, organizations, salesReceipts, withTenantTx, type TezAccountDb, type TezAccountTx } from '@tezaccount/db';
import { toMinor, type PostedReceiptRows, type ReceiptRowsInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { recordTranchePaymentInTx } from '../tranches/tranche-payment-tx.js';

interface ReceiptBatch extends ReceiptRowsInput {
  organizationId: string;
  actorId?: string;
  idempotencyKey?: string;
}

export async function postReceiptRows(db: TezAccountDb, input: ReceiptBatch) {
  const { organizationId, idempotencyKey, ...requestPayload } = input;

  if (!idempotencyKey?.trim()) {
    throw new DomainError('An idempotency key is required', 400, 'IDEMPOTENCY_KEY_REQUIRED');
  }

  return withTenantTx(db, organizationId, async tx => {
    const { result } = await runIdempotentTx(tx, {
      organizationId, scope: 'POST:/api/sales/tranches/batch', idempotencyKey, requestPayload, statusCode: 201,
      execute: () => postBatchTx(tx, input),
    });

    return result;
  });
}

async function postBatchTx(tx: TezAccountTx, input: ReceiptBatch): Promise<PostedReceiptRows> {
  const { organizationId, actorId, rows, paymentDate } = input;

  if (paymentDate > todayIsoDate()) {
    throw new DomainError('Receipt date cannot be in the future', 400, 'FUTURE_RECEIPT');
  }

  const ids = [...new Set(rows.map(row => row.customerId))];
  const active = await tx.select({ id: customers.id }).from(customers)
    .where(and(eq(customers.organizationId, organizationId), eq(customers.status, 'active'), inArray(customers.id, ids)))
    .orderBy(asc(customers.id)).for('no key update');

  if (active.length !== ids.length) {
    throw new NotFoundError('Choose active Customers for every receipt row');
  }

  const [settings] = await tx.select({ mode: organizations.trancheDefaultMode }).from(organizations)
    .where(eq(organizations.id, organizationId));
  const allocationMode = settings?.mode === 'priority_waterfall' ? 'priority_waterfall' : 'pro_rata';
  const receipts: PostedReceiptRows['receipts'] = [];
  let totalMinor = 0n;

  for (const [index, row] of rows.entries()) {
    const rowNo = index + 1;

    if (row.bankAccountCode === NOMINAL_CODES.CASH_ON_HAND) {
      throw new DomainError(`Row ${rowNo}: choose cash or a bank account`, 400, 'INVALID_BANK_NOMINAL');
    }

    const posted = await recordTranchePaymentInTx(tx, {
      organizationId, actorId, paymentDate, allocationMode, ...row, paymentMode: row.bankAccountCode ? 'bank_transfer' : 'cash',
    });
    const [receipt] = await tx.select({ advance: salesReceipts.unallocatedMinor }).from(salesReceipts)
      .where(and(eq(salesReceipts.organizationId, organizationId), eq(salesReceipts.id, posted.receiptId)));

    if (!receipt) {
      throw new DomainError('Customer Receipt unavailable', 500);
    }

    if (receipt.advance > 0n && !input.allowAdvance) {
      throw new DomainError(`Row ${rowNo} exceeds the open balance. Adjust the amount or allow advances.`, 400, 'ADVANCE_CONSENT_REQUIRED');
    }

    const amount = toMinor(row.amountMajor);

    totalMinor += amount;
    receipts.push({ ...posted, rowNo, customerId: row.customerId, amountMinor: amount.toString(), advanceMinor: receipt.advance.toString() });
  }

  const batchId = crypto.randomUUID();

  await tx.insert(auditLogs).values({
    organizationId, actorId, eventType: 'post', entityType: 'receipt_batch', entityId: batchId,
    diffJson: { paymentDate, allowAdvance: input.allowAdvance, allocationMode, receipts, totalMinor: totalMinor.toString() },
  });

  return { batchId, receipts, totalMinor: totalMinor.toString() };
}
