import { and, asc, eq } from 'drizzle-orm';
import {
  assertEntryDateUnlocked,
  CASH_BASIS_VOUCHER_TYPES,
  journalMachine,
  transition,
  type JournalLineInput,
} from '@tallymatic/accounting-core';
import { accounts, journalEntries, journalLines, type TallymaticTx } from '@tallymatic/db';
import type { JournalStatus, VoucherType } from '@tallymatic/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { resolveTenantDefaultsTx, todayIsoDate } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from './document-sequence.js';
import { postJournalInTx, resolveActorLockPolicyTx } from './journal-writer.js';

export async function reverseSubledgerJournalTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    journalEntryId: string | null;
    reversalDate: string;
    reason: string;
    actorId?: string;
  }
): Promise<{ id: string; voucherNo: string } | null> {
  if (!params.journalEntryId) {
    return null;
  }

  const [target] = await tx
    .select()
    .from(journalEntries)
    .where(and(eq(journalEntries.id, params.journalEntryId), eq(journalEntries.organizationId, params.organizationId)))
    .for('update');

  if (!target) {
    throw new NotFoundError('Linked journal entry not found');
  }

  if (params.reversalDate < target.entryDate) {
    throw new DomainError(
      `Void date (${params.reversalDate}) cannot be earlier than original voucher date (${target.entryDate})`,
      400,
      'VOID_DATE_BEFORE_DOCUMENT'
    );
  }

  const lockPolicy = await resolveActorLockPolicyTx(tx, params.organizationId, params.actorId);

  if (lockPolicy) {
    const today = todayIsoDate();

    assertEntryDateUnlocked(target.entryDate, lockPolicy, today);
    assertEntryDateUnlocked(params.reversalDate, lockPolicy, today);
  }

  const nextStatus = transition(journalMachine, target.status as JournalStatus, 'REVERSE', {
    isBalanced: true,
    lockDatePassed: true,
    hasReversalEntryId: true,
  }).to;

  const [origLines, acctRows] = await Promise.all([
    tx.select().from(journalLines).where(and(eq(journalLines.journalEntryId, target.id), eq(journalLines.organizationId, params.organizationId))),
    tx.select({ id: accounts.id, code: accounts.code }).from(accounts).where(eq(accounts.organizationId, params.organizationId)),
  ]);
  const codeById = new Map(acctRows.map((a) => [a.id, a.code]));
  const defaults = await resolveTenantDefaultsTx(tx, params.organizationId);
  const branchId = target.branchId ?? defaults.branchId;
  const voucherNo = await nextDocumentNumberTx(tx, params.organizationId, branchId, 'JN', params.reversalDate);
  const targetIsCashBasis = CASH_BASIS_VOUCHER_TYPES.has(target.voucherType as VoucherType);
  const settledIso = `${params.reversalDate}T00:00:00.000Z`;

  const reversedLines: JournalLineInput[] = origLines.map((line) => {
    const code = codeById.get(line.accountId);

    if (!code) {
      throw new DomainError('Missing account code on original journal line', 500, 'ACCOUNT_MISSING');
    }

    return {
      accountCode: code,
      description: `Void ${target.voucherNo}: ${params.reason}`,
      currencyCode: line.currencyCode,
      exchangeRate: Number(line.exchangeRate),
      debitBaseMinor: line.creditBaseMinor,
      creditBaseMinor: line.debitBaseMinor,
      debitTxnMinor: line.creditTxnMinor,
      creditTxnMinor: line.debitTxnMinor,
      businessUnitId: line.businessUnitId ?? undefined,
      projectId: line.projectId ?? undefined,
      partyType: (line.partyType as 'customer' | 'supplier' | 'employee' | null) ?? undefined,
      partyId: line.partyId ?? undefined,
      productId: line.productId ?? undefined,
      cashSettledAt: line.cashSettledAt || targetIsCashBasis ? settledIso : undefined,
    };
  });

  const reversal = await postJournalInTx(tx, {
    organizationId: params.organizationId,
    branchId,
    actorId: params.actorId,
    lockPolicy,
    voucherType: 'JN',
    voucherNo,
    entryDate: params.reversalDate,
    reference: target.voucherNo,
    memo: `Void ${target.voucherNo}: ${params.reason}`,
    lines: reversedLines,
    reversalOfEntryId: target.id,
  });

  const updated = await tx
    .update(journalEntries)
    .set({ status: nextStatus, reversedByEntryId: reversal.id })
    .where(and(eq(journalEntries.id, target.id), eq(journalEntries.status, 'posted')))
    .returning({ id: journalEntries.id });

  if (updated.length === 0) {
    throw new StateConflictError(`Concurrent void on journal ${target.voucherNo}`);
  }

  return { id: reversal.id, voucherNo };
}

export async function reverseLinkedJournalsTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    sourceEntityType: string;
    sourceEntityId: string;
    reversalDate: string;
    reason: string;
    actorId?: string;
  }
): Promise<number> {
  const linked = await tx
    .select({ id: journalEntries.id })
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.organizationId, params.organizationId),
        eq(journalEntries.sourceEntityType, params.sourceEntityType),
        eq(journalEntries.sourceEntityId, params.sourceEntityId),
        eq(journalEntries.status, 'posted')
      )
    )
    .orderBy(asc(journalEntries.entryDate), asc(journalEntries.createdAt));

  for (const row of linked) {
    await reverseSubledgerJournalTx(tx, {
      organizationId: params.organizationId,
      journalEntryId: row.id,
      reversalDate: params.reversalDate,
      reason: params.reason,
      actorId: params.actorId,
    });
  }

  return linked.length;
}
