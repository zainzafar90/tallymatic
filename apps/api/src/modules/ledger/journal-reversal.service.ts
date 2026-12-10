import { and, eq, isNotNull, or } from 'drizzle-orm';
import {
  assertEntryDateUnlocked,
  CASH_BASIS_VOUCHER_TYPES,
  journalMachine,
  transition,
  type JournalLineInput,
} from '@tezaccount/accounting-core';
import {
  accounts,
  auditLogs,
  fxRevaluations,
  journalEntries,
  journalLines,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import type { JournalStatus, ReverseJournalInput, VoucherType } from '@tezaccount/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx, todayIsoDate } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from './document-sequence.js';
import { postJournalInTx, resolveActorLockPolicyTx } from './journal-writer.js';

const REVERSIBLE_STANDALONE_VOUCHERS = new Set<string>(['JN', 'EP', 'ER', 'TRI', 'TRO', 'FXR']);

export async function reverseJournalEntry(
  db: TezAccountDb,
  input: ReverseJournalInput & {
    organizationId: string;
    journalId: string;
    actorId?: string;
    idempotencyKey?: string;
  }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, journalId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'journal_reversal',
      idempotencyKey,
      requestPayload: { journalId, ...payload },
      statusCode: 201,
      execute: async () => {
        const [target] = await tx
          .select()
          .from(journalEntries)
          .where(and(eq(journalEntries.id, journalId), eq(journalEntries.organizationId, organizationId)))
          .for('update');

        if (!target) {
          throw new NotFoundError('Journal entry not found');
        }

        if (!REVERSIBLE_STANDALONE_VOUCHERS.has(target.voucherType) || target.sourceEntityType) {
          throw new StateConflictError(
            `Sub-ledger voucher ${target.voucherType} cannot be reversed directly; reverse via source workflow`,
            'SUBLEDGER_REVERSAL_BLOCKED'
          );
        }

        if (target.voucherType === 'FXR') {
          const [pairedFxr] = await tx
            .select({ id: fxRevaluations.id })
            .from(fxRevaluations)
            .where(
              and(
                eq(fxRevaluations.organizationId, organizationId),
                isNotNull(fxRevaluations.reversalJournalEntryId),
                or(
                  eq(fxRevaluations.journalEntryId, target.id),
                  eq(fxRevaluations.reversalJournalEntryId, target.id)
                )
              )
            )
            .limit(1);

          if (pairedFxr) {
            throw new StateConflictError(
              'Auto-reversing month-end FX revaluation pairs cannot be reversed individually',
              'SUBLEDGER_REVERSAL_BLOCKED'
            );
          }
        }

        if (target.reversalOfEntryId) {
          throw new StateConflictError('Cannot reverse a reversing journal entry', 'ALREADY_REVERSAL_ENTRY');
        }

        if (payload.reversalDate < target.entryDate) {
          throw new DomainError(
            `Reversal date (${payload.reversalDate}) cannot be earlier than original entry date (${target.entryDate})`,
            400,
            'INVALID_REVERSAL_DATE'
          );
        }

        const lockPolicy = await resolveActorLockPolicyTx(tx, organizationId, actorId);

        if (lockPolicy) {
          assertEntryDateUnlocked(payload.reversalDate, lockPolicy, todayIsoDate());
        }

        const nextStatus = transition(journalMachine, target.status as JournalStatus, 'REVERSE', {
          isBalanced: true,
          lockDatePassed: true,
          hasReversalEntryId: true,
        }).to;

        const [origLines, acctRows] = await Promise.all([
          tx.select().from(journalLines).where(eq(journalLines.journalEntryId, target.id)),
          tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)),
        ]);
        const codeById = new Map(acctRows.map((a) => [a.id, a.code]));
        const defaults = await resolveTenantDefaultsTx(tx, organizationId);
        const branchId = target.branchId ?? defaults.branchId;
        const voucherNo = await nextDocumentNumberTx(tx, organizationId, branchId, 'JN');
        const targetIsCashBasis = CASH_BASIS_VOUCHER_TYPES.has(target.voucherType as VoucherType);
        const settledIso = `${payload.reversalDate}T00:00:00.000Z`;

        const reversedLines: JournalLineInput[] = origLines.map((line) => {
          const code = codeById.get(line.accountId);

          if (!code) {
            throw new DomainError('Missing account code on original journal line', 500, 'ACCOUNT_MISSING');
          }

          return {
            accountCode: code,
            description: `Reversal of ${target.voucherNo}: ${payload.reason}`,
            currencyCode: line.currencyCode,
            exchangeRate: line.exchangeRate,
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
          organizationId,
          branchId,
          actorId,
          lockPolicy,
          voucherType: 'JN',
          voucherNo,
          entryDate: payload.reversalDate,
          reference: target.voucherNo,
          memo: `Reversal of ${target.voucherNo}: ${payload.reason}`,
          lines: reversedLines,
          reversalOfEntryId: target.id,
        });

        const updated = await tx
          .update(journalEntries)
          .set({ status: nextStatus, reversedByEntryId: reversal.id })
          .where(and(eq(journalEntries.id, target.id), eq(journalEntries.status, 'posted')))
          .returning({ id: journalEntries.id });

        if (updated.length === 0) {
          throw new StateConflictError(`Concurrent reversal on journal ${target.voucherNo}`);
        }

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'reverse',
          entityType: 'journal_entry',
          entityId: target.id,
          diffJson: { originalVoucherNo: target.voucherNo, reversalVoucherNo: voucherNo, reason: payload.reason },
        });

        return { originalId: target.id, reversalId: reversal.id, reversalVoucherNo: voucherNo };
      },
    });

    return { reversal: result, replayed };
  });
}
