import type { DocumentDraftRef } from '@tezaccount/shared';
import { consumeDocumentDraftTx, draftFingerprint, draftPostingKey } from '../drafts/document-draft.service.js';
import { and, eq } from 'drizzle-orm';
import { accounts, auditLogs, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import type { PostCashVoucherInput } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { ensureDefaultCoaAccountsTx } from '../ledger/ensure-extended-coa.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { QUICK_EXPENSE_CODES } from '../ledger/nominal-codes.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';

export async function postCashVoucher(
  db: TezAccountDb,
  input: PostCashVoucherInput & { organizationId: string; actorId?: string; idempotencyKey?: string; draft?: DocumentDraftRef }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId, scope: 'POST:/api/banking/vouchers',
      idempotencyKey: draftPostingKey({ draft: input.draft, organizationId, idempotencyKey }),
      requestPayload: { ...payload, draft: draftFingerprint(input) }, statusCode: 201,
      execute: async () => {
        await consumeDocumentDraftTx(tx, input, payload.docType === 'ER' ? 'bank_receipt' : 'bank_payment');

        const amountMinor = resolveMoneyMinor(payload.amountMinor, payload.amountMajor, 'voucher');

        if (amountMinor <= 0n) {
          throw new DomainError('Voucher amount must be positive', 400, 'INVALID_AMOUNT');
        }

        const [defaults, { baseCurrency }] = await Promise.all([
          resolveTenantDefaultsTx(tx, organizationId),
          resolveOrgBaseCurrencyTx(tx, organizationId),
        ]);

        if (payload.docType === 'EP' && QUICK_EXPENSE_CODES.includes(payload.offsetAccountCode)) {
          await ensureDefaultCoaAccountsTx(tx, organizationId, [payload.offsetAccountCode]);
        }

        const [[bankAcct], [offsetAcct]] = await Promise.all([
          tx.select().from(accounts).where(and(eq(accounts.organizationId, organizationId), eq(accounts.code, payload.bankAccountCode))).limit(1),
          tx.select().from(accounts).where(and(eq(accounts.organizationId, organizationId), eq(accounts.code, payload.offsetAccountCode))).limit(1),
        ]);

        if (!bankAcct || !bankAcct.isBankOrCash || bankAcct.status !== 'active' || !bankAcct.allowPaymentReceipt) {
          throw new DomainError(`Invalid cash/bank account ${payload.bankAccountCode}`, 400, 'INVALID_BANK_NOMINAL');
        }

        if (bankAcct.currencyCode.toUpperCase() !== baseCurrency) {
          throw new DomainError(`Cash vouchers require a ${baseCurrency} account; use Bank Transfer or Supplier Bill/Payment for ${bankAcct.currencyCode}`, 400, 'FOREIGN_BANK_VOUCHER_UNSUPPORTED');
        }

        if (!offsetAcct || offsetAcct.status !== 'active' || offsetAcct.isControlAccount) {
          throw new DomainError(`Invalid offset nominal ${payload.offsetAccountCode}`, 400, 'INVALID_OFFSET_NOMINAL');
        }

        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, payload.docType, payload.voucherDate);
        const settledIso = `${payload.voucherDate}T00:00:00.000Z`;
        const isExpense = payload.docType === 'EP';
        const journal = await postJournalInTx(tx, {
          organizationId, branchId: defaults.branchId, actorId, voucherType: payload.docType, voucherNo,
          entryDate: payload.voucherDate, reference: payload.reference ?? voucherNo, memo: payload.memo,
          lines: [
            { accountCode: isExpense ? offsetAcct.code : bankAcct.code, description: payload.memo, debitBaseMinor: amountMinor, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
            { accountCode: isExpense ? bankAcct.code : offsetAcct.code, description: payload.memo, debitBaseMinor: 0n, creditBaseMinor: amountMinor, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
          ],
        });

        await tx.insert(auditLogs).values({
          organizationId, actorId, eventType: 'post', entityType: 'cash_voucher', entityId: journal.id,
          diffJson: { voucherNo, docType: payload.docType, amountMinor: amountMinor.toString() },
        });

        return { id: journal.id, voucherNo, docType: payload.docType, amountMinor: amountMinor.toString() };
      },
    });

    return { voucher: result, replayed };
  });
}
