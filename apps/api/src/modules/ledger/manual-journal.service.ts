import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import type { DocumentDraftRef } from '@tezaccount/shared';
import { consumeDocumentDraftTx, draftFingerprint, draftPostingKey } from '../drafts/document-draft.service.js';
import { eq } from 'drizzle-orm';
import type { JournalLineInput } from '@tezaccount/accounting-core';
import { accounts, auditLogs, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { minorStringToBigInt, toMinor, type CreateManualJournalInput } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from './document-sequence.js';
import { postJournalInTx } from './journal-writer.js';

export { reverseJournalEntry } from './journal-reversal.service.js';

function resolveSideMinor(minorStr: string | undefined, major: string | number | undefined, scale: number): bigint {
  if (minorStr !== undefined) {
    return minorStringToBigInt(minorStr);
  }

  if (major !== undefined) {
    return toMinor(major, scale);
  }

  return 0n;
}

export async function postManualJournal(
  db: TezAccountDb,
  input: CreateManualJournalInput & { organizationId: string; actorId?: string; idempotencyKey?: string; draft?: DocumentDraftRef }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/accounting/journals',
      idempotencyKey: draftPostingKey({ draft: input.draft, organizationId, idempotencyKey }),
      requestPayload: { ...payload, draft: draftFingerprint(input) },
      statusCode: 201,
      execute: async () => {
        await consumeDocumentDraftTx(tx, input, 'journal');

        const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, organizationId);
        const defaults = await resolveTenantDefaultsTx(tx, organizationId);
        const acctRows = await tx.select().from(accounts).where(eq(accounts.organizationId, organizationId));
        const acctByCode = new Map(acctRows.map((a) => [a.code, a]));

        const lines: JournalLineInput[] = payload.lines.map((line) => {
          const acct = acctByCode.get(line.accountCode);

          if (!acct || acct.status !== 'active') {
            throw new DomainError(`Nominal ${line.accountCode} is missing or inactive`, 400, 'INVALID_NOMINAL');
          }

          if (acct.isControlAccount) {
            throw new DomainError(
              `Control nominal ${line.accountCode} cannot be posted via manual JV`,
              400,
              'CONTROL_ACCOUNT_LOCKED'
            );
          }

          return {
            accountCode: line.accountCode,
            description: line.description ?? payload.memo,
            debitBaseMinor: resolveSideMinor(line.debitMinor, line.debitMajor, baseDigits),
            creditBaseMinor: resolveSideMinor(line.creditMinor, line.creditMajor, baseDigits),
            businessUnitId: line.businessUnitId,
            projectId: line.projectId,
          };
        });

        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'JN');
        const entry = await postJournalInTx(tx, {
          organizationId,
          branchId: defaults.branchId,
          actorId,
          voucherType: 'JN',
          voucherNo,
          entryDate: payload.entryDate,
          reference: payload.reference ?? voucherNo,
          memo: payload.memo,
          lines,
        });

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'post',
          entityType: 'journal_entry',
          entityId: entry.id,
          diffJson: { voucherNo, memo: payload.memo, lineCount: lines.length },
        });

        return { id: entry.id, voucherNo };
      },
    });

    return { journal: result, replayed };
  });
}
