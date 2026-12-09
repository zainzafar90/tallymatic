import { and, eq } from 'drizzle-orm';
import {
  accounts,
  auditLogs,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import type { PostBankTransferInput, PostCashVoucherInput } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { ensureDefaultCoaAccountsTx } from '../ledger/ensure-extended-coa.js';
import { QUICK_EXPENSE_CODES } from '../ledger/nominal-codes.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';

export async function postBankTransfer(
  db: TallymaticDb,
  input: PostBankTransferInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/banking/transfers',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        if (payload.fromAccountCode === payload.toAccountCode) {
          throw new DomainError('Source and destination accounts must differ', 400, 'SAME_TRANSFER_ACCOUNT');
        }

        const amountMinor = resolveMoneyMinor(payload.amountMinor, payload.amountMajor, 'transfer');

        if (amountMinor <= 0n) {
          throw new DomainError('Transfer amount must be positive', 400, 'INVALID_AMOUNT');
        }

        const defaults = await resolveTenantDefaultsTx(tx, organizationId);
        const acctRows = await tx.select().from(accounts).where(eq(accounts.organizationId, organizationId));
        const fromAcct = acctRows.find((a) => a.code === payload.fromAccountCode);
        const toAcct = acctRows.find((a) => a.code === payload.toAccountCode);

        if (!fromAcct || !fromAcct.isBankOrCash || fromAcct.status !== 'active') {
          throw new DomainError(`Invalid source cash/bank account ${payload.fromAccountCode}`, 400, 'INVALID_SOURCE_ACCOUNT');
        }

        if (!toAcct || !toAcct.isBankOrCash || toAcct.status !== 'active') {
          throw new DomainError(`Invalid destination cash/bank account ${payload.toAccountCode}`, 400, 'INVALID_DEST_ACCOUNT');
        }

        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'TRI');
        const settledIso = `${payload.transferDate}T00:00:00.000Z`;
        const journal = await postJournalInTx(tx, {
          organizationId,
          branchId: defaults.branchId,
          actorId,
          voucherType: 'TRI',
          voucherNo,
          entryDate: payload.transferDate,
          reference: payload.reference ?? voucherNo,
          memo: payload.memo ?? `Transfer ${fromAcct.name} -> ${toAcct.name}`,
          lines: [
            {
              accountCode: toAcct.code,
              description: `${voucherNo} transfer in from ${fromAcct.code}`,
              debitBaseMinor: amountMinor,
              creditBaseMinor: 0n,
              businessUnitId: payload.businessUnitId,
              cashSettledAt: settledIso,
            },
            {
              accountCode: fromAcct.code,
              description: `${voucherNo} transfer out to ${toAcct.code}`,
              debitBaseMinor: 0n,
              creditBaseMinor: amountMinor,
              businessUnitId: payload.businessUnitId,
              cashSettledAt: settledIso,
            },
          ],
        });

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'post',
          entityType: 'bank_transfer',
          entityId: journal.id,
          diffJson: { voucherNo, from: fromAcct.code, to: toAcct.code, amountMinor: amountMinor.toString() },
        });

        return { id: journal.id, voucherNo, amountMinor: amountMinor.toString() };
      },
    });

    return { transfer: result, replayed };
  });
}

export async function postCashVoucher(
  db: TallymaticDb,
  input: PostCashVoucherInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/banking/vouchers',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        const amountMinor = resolveMoneyMinor(payload.amountMinor, payload.amountMajor, 'voucher');

        if (amountMinor <= 0n) {
          throw new DomainError('Voucher amount must be positive', 400, 'INVALID_AMOUNT');
        }

        const defaults = await resolveTenantDefaultsTx(tx, organizationId);

        if (payload.docType === 'EP' && QUICK_EXPENSE_CODES.includes(payload.offsetAccountCode)) {
          await ensureDefaultCoaAccountsTx(tx, organizationId, [payload.offsetAccountCode]);
        }

        const [bankAcct] = await tx
          .select()
          .from(accounts)
          .where(and(eq(accounts.organizationId, organizationId), eq(accounts.code, payload.bankAccountCode)))
          .limit(1);
        const [offsetAcct] = await tx
          .select()
          .from(accounts)
          .where(and(eq(accounts.organizationId, organizationId), eq(accounts.code, payload.offsetAccountCode)))
          .limit(1);

        if (!bankAcct || !bankAcct.isBankOrCash || bankAcct.status !== 'active' || !bankAcct.allowPaymentReceipt) {
          throw new DomainError(`Invalid cash/bank account ${payload.bankAccountCode}`, 400, 'INVALID_BANK_NOMINAL');
        }

        if (!offsetAcct || offsetAcct.status !== 'active' || offsetAcct.isControlAccount) {
          throw new DomainError(`Invalid offset nominal ${payload.offsetAccountCode}`, 400, 'INVALID_OFFSET_NOMINAL');
        }

        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, payload.docType);
        const settledIso = `${payload.voucherDate}T00:00:00.000Z`;
        const isExpense = payload.docType === 'EP';
        const journal = await postJournalInTx(tx, {
          organizationId,
          branchId: defaults.branchId,
          actorId,
          voucherType: payload.docType,
          voucherNo,
          entryDate: payload.voucherDate,
          reference: payload.reference ?? voucherNo,
          memo: payload.memo,
          lines: [
            {
              accountCode: isExpense ? offsetAcct.code : bankAcct.code,
              description: payload.memo,
              debitBaseMinor: amountMinor,
              creditBaseMinor: 0n,
              businessUnitId: payload.businessUnitId,
              cashSettledAt: settledIso,
            },
            {
              accountCode: isExpense ? bankAcct.code : offsetAcct.code,
              description: payload.memo,
              debitBaseMinor: 0n,
              creditBaseMinor: amountMinor,
              businessUnitId: payload.businessUnitId,
              cashSettledAt: settledIso,
            },
          ],
        });

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'post',
          entityType: 'cash_voucher',
          entityId: journal.id,
          diffJson: { voucherNo, docType: payload.docType, amountMinor: amountMinor.toString() },
        });

        return { id: journal.id, voucherNo, docType: payload.docType, amountMinor: amountMinor.toString() };
      },
    });

    return { voucher: result, replayed };
  });
}
