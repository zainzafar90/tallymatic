import { and, eq } from 'drizzle-orm';
import { lcMachine, transition, type LcStatus } from '@tallymatic/accounting-core';
import { accounts, lettersOfCredit, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import type { CancelLcInput } from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

export async function cancelLc(
  db: TallymaticDb,
  input: CancelLcInput & { organizationId: string; lcId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [lc] = await tx.select().from(lettersOfCredit)
      .where(and(eq(lettersOfCredit.id, input.lcId), eq(lettersOfCredit.organizationId, input.organizationId))).for('update');

    if (!lc) {
      throw new NotFoundError('Letter of Credit not found');
    }

    const nextState = transition(lcMachine, lc.status as LcStatus, 'CANCEL', {}).to;

    if (lc.marginDepositMinor > 0n) {
      const bankCode = input.bankAccountCode ?? NOMINAL_CODES.CURRENT_BANK;
      const [defaults, [bank]] = await Promise.all([
        resolveTenantDefaultsTx(tx, input.organizationId),
        tx.select().from(accounts).where(and(eq(accounts.organizationId, input.organizationId), eq(accounts.code, bankCode))).limit(1),
      ]);

      if (!bank || !bank.isBankOrCash || bank.status !== 'active') {
        throw new DomainError(`Invalid bank account ${bankCode}`, 400, 'INVALID_BANK_NOMINAL');
      }

      const voucherNo = await nextDocumentNumberTx(tx, input.organizationId, defaults.branchId, 'LC');

      await postJournalInTx(tx, {
        organizationId: input.organizationId, branchId: defaults.branchId, actorId: input.actorId, voucherType: 'LC', voucherNo,
        entryDate: input.cancelDate, reference: lc.lcNumber, memo: `LC Cancel ${lc.lcNumber}: ${input.reason}`,
        lines: [
          { accountCode: bank.code, description: `${lc.lcNumber} margin refund`, debitBaseMinor: lc.marginDepositMinor, creditBaseMinor: 0n, businessUnitId: lc.businessUnitId ?? undefined, cashSettledAt: `${input.cancelDate}T00:00:00.000Z` },
          { accountCode: NOMINAL_CODES.LC_MARGIN_DEPOSIT, description: `${lc.lcNumber} release margin`, debitBaseMinor: 0n, creditBaseMinor: lc.marginDepositMinor, businessUnitId: lc.businessUnitId ?? undefined, partyType: 'supplier', partyId: lc.supplierId },
        ],
      });
    }

    await tx.update(lettersOfCredit).set({ status: nextState, notes: input.reason }).where(eq(lettersOfCredit.id, lc.id));

    return { lc: { id: lc.id, lcNumber: lc.lcNumber, status: nextState } };
  });
}
