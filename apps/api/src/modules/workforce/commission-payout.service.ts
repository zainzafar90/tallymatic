import { and, eq } from 'drizzle-orm';
import { accounts, commissionPayouts, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import { minorToNumber, type PayCommissionInput } from '@tallymatic/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

export async function paySalesCommission(
  db: TallymaticDb,
  input: PayCommissionInput & { organizationId: string; payoutId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [payout] = await tx
      .select()
      .from(commissionPayouts)
      .where(and(eq(commissionPayouts.id, input.payoutId), eq(commissionPayouts.organizationId, input.organizationId)))
      .for('update');

    if (!payout) {
      throw new NotFoundError('Commission accrual not found');
    }

    if (payout.status !== 'accrued') {
      throw new StateConflictError('Commission payout is already paid', 'COMMISSION_ALREADY_PAID');
    }

    const bankCode = input.bankAccountCode ?? NOMINAL_CODES.CURRENT_BANK;
    const [defaults, [bank]] = await Promise.all([
      resolveTenantDefaultsTx(tx, input.organizationId),
      tx.select().from(accounts).where(and(eq(accounts.organizationId, input.organizationId), eq(accounts.code, bankCode))).limit(1),
    ]);

    if (!bank || !bank.isBankOrCash || bank.status !== 'active' || !bank.allowPaymentReceipt) {
      throw new DomainError(`Invalid bank/cash nominal ${bankCode}`, 400, 'INVALID_BANK_NOMINAL');
    }

    const voucherNo = await nextDocumentNumberTx(tx, input.organizationId, defaults.branchId, 'EP');
    const settledIso = `${input.paidDate}T00:00:00.000Z`;
    const journal = await postJournalInTx(tx, {
      organizationId: input.organizationId,
      branchId: defaults.branchId,
      actorId: input.actorId,
      voucherType: 'EP',
      voucherNo,
      entryDate: input.paidDate,
      reference: payout.voucherNo,
      memo: input.notes ?? `Commission payout ${payout.voucherNo}`,
      sourceEntityType: 'commission_payout',
      sourceEntityId: payout.id,
      lines: [
        { accountCode: NOMINAL_CODES.COMMISSIONS_PAYABLE, description: `${voucherNo} settle commission`, debitBaseMinor: payout.commissionMinor, creditBaseMinor: 0n, partyType: 'employee', partyId: payout.employeeId, cashSettledAt: settledIso },
        { accountCode: bank.code, description: `${voucherNo} bank/cash payout`, debitBaseMinor: 0n, creditBaseMinor: payout.commissionMinor, partyType: 'employee', partyId: payout.employeeId, cashSettledAt: settledIso },
      ],
    });

    await tx
      .update(commissionPayouts)
      .set({ status: 'paid', paidDate: input.paidDate, bankAccountId: bank.id, payoutJournalEntryId: journal.id })
      .where(eq(commissionPayouts.id, payout.id));

    return { payout: { id: payout.id, voucherNo, status: 'paid', amount: minorToNumber(payout.commissionMinor) } };
  });
}
