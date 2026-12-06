import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import {
  validateAndBuildJournalEntry,
  type JournalLineInput,
  type LockDatePolicy,
} from '@tallymatic/accounting-core';
import { accounts, journalEntries, journalLines, type TallymaticTx } from '@tallymatic/db';
import type { VoucherType } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from './document-sequence.js';

export interface PostJournalInput {
  organizationId: string;
  branchId: string;
  voucherType: VoucherType;
  voucherNo?: string;
  entryDate: string;
  reference?: string;
  memo?: string;
  sourceEntityType?: string;
  sourceEntityId?: string;
  reversalOfEntryId?: string;
  lockPolicy?: LockDatePolicy;
  accountIdMap?: Map<string, string>;
  lines: JournalLineInput[];
}

export async function getAccountIdMapTx(
  tx: TallymaticTx,
  organizationId: string
): Promise<Map<string, string>> {
  const rows = await tx
    .select({ id: accounts.id, code: accounts.code })
    .from(accounts)
    .where(eq(accounts.organizationId, organizationId));

  return new Map(rows.map((row) => [row.code, row.id]));
}

export async function postJournalInTx(
  tx: TallymaticTx,
  input: PostJournalInput
): Promise<{ id: string; voucherNo: string }> {
  const voucherNo =
    input.voucherNo ??
    (await nextDocumentNumberTx(tx, input.organizationId, input.branchId, input.voucherType));

  const validated = validateAndBuildJournalEntry(
    {
      id: randomUUID(),
      organizationId: input.organizationId,
      voucherType: input.voucherType,
      voucherNo,
      entryDate: input.entryDate,
      reference: input.reference,
      memo: input.memo,
      sourceEntityType: input.sourceEntityType,
      sourceEntityId: input.sourceEntityId,
      lines: input.lines,
    },
    input.lockPolicy,
    todayIsoDate()
  );

  const accountIds = input.accountIdMap ?? (await getAccountIdMapTx(tx, input.organizationId));

  /* Insert draft, add lines, then finalize atomically */
  const [entry] = await tx
    .insert(journalEntries)
    .values({
      organizationId: input.organizationId,
      branchId: input.branchId,
      voucherType: validated.voucherType,
      voucherNo: validated.voucherNo,
      entryDate: validated.entryDate,
      reference: validated.reference,
      memo: validated.memo,
      sourceEntityType: validated.sourceEntityType,
      sourceEntityId: validated.sourceEntityId,
      reversalOfEntryId: input.reversalOfEntryId,
      status: 'draft',
    })
    .returning();

  if (!entry) {
    throw new DomainError('Failed to create journal header', 500, 'JOURNAL_INSERT_FAILED');
  }

  await tx.insert(journalLines).values(
    validated.lines.map((line, index) => {
      const accountId = accountIds.get(line.accountCode);

      if (!accountId) {
        throw new DomainError(`Unknown COA account code: ${line.accountCode}`, 400, 'UNKNOWN_NOMINAL');
      }

      return {
        organizationId: input.organizationId,
        journalEntryId: entry.id,
        lineNo: index + 1,
        accountId,
        description: line.description,
        currencyCode: line.currencyCode ?? 'PKR',
        exchangeRate: String(line.exchangeRate ?? 1),
        debitTxnMinor: line.debitTxnMinor ?? line.debitBaseMinor,
        creditTxnMinor: line.creditTxnMinor ?? line.creditBaseMinor,
        debitBaseMinor: line.debitBaseMinor,
        creditBaseMinor: line.creditBaseMinor,
        branchId: input.branchId,
        businessUnitId: line.businessUnitId,
        partyType: line.partyType,
        partyId: line.partyId,
        productId: line.productId,
        cashSettledAt: line.cashSettledAt ? new Date(line.cashSettledAt) : undefined,
      };
    })
  );

  await tx
    .update(journalEntries)
    .set({ status: 'posted', postedAt: new Date() })
    .where(eq(journalEntries.id, entry.id));

  return { id: entry.id, voucherNo: entry.voucherNo };
}
