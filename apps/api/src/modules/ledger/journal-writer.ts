import { randomUUID } from 'node:crypto';
import { validateAndBuildJournalEntry, type JournalLineInput } from '@tallymatic/accounting-core';
import { accounts, journalEntries, journalLines, type TallymaticTx } from '@tallymatic/db';
import type { VoucherType } from '@tallymatic/shared';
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
  lines: JournalLineInput[];
}

export async function getAccountIdMapTx(tx: TallymaticTx): Promise<Map<string, string>> {
  const rows = await tx.select({ id: accounts.id, code: accounts.code }).from(accounts);
  return new Map(rows.map((row) => [row.code, row.id]));
}

export async function postJournalInTx(
  tx: TallymaticTx,
  input: PostJournalInput
): Promise<{ id: string; voucherNo: string }> {
  const voucherNo =
    input.voucherNo ??
    (await nextDocumentNumberTx(tx, input.organizationId, input.branchId, input.voucherType));

  const validated = validateAndBuildJournalEntry({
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
  });

  const accountIds = await getAccountIdMapTx(tx);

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
      status: 'posted',
      postedAt: new Date(),
    })
    .returning();

  await tx.insert(journalLines).values(
    validated.lines.map((line, index) => {
      const accountId = accountIds.get(line.accountCode);
      if (!accountId) {
        throw new Error(`Unknown COA account code: ${line.accountCode}`);
      }
      return {
        organizationId: input.organizationId,
        journalEntryId: entry!.id,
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

  return { id: entry!.id, voucherNo: entry!.voucherNo };
}
