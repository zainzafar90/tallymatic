import type { JournalEntryRecord } from '@tezaccount/accounting-core';
import type { journalEntries, journalLines } from '@tezaccount/db';
import { minorToNumber, type AccountingBasis, type JournalStatus, type VoucherType } from '@tezaccount/shared';

export function assembleJournalEntries(
  entryRows: Array<typeof journalEntries.$inferSelect>,
  lineRows: Array<typeof journalLines.$inferSelect>,
  codeByAccountId: Map<string, string>
): JournalEntryRecord[] {
  const linesByEntry = new Map<string, Array<typeof journalLines.$inferSelect>>();

  for (const line of lineRows) {
    const list = linesByEntry.get(line.journalEntryId) ?? [];

    list.push(line);
    linesByEntry.set(line.journalEntryId, list);
  }

  return entryRows.map((entry) => ({
    id: entry.id,
    organizationId: entry.organizationId,
    voucherType: entry.voucherType as VoucherType,
    voucherNo: entry.voucherNo,
    entryDate: entry.entryDate,
    reference: entry.reference ?? undefined,
    memo: entry.memo ?? undefined,
    status: entry.status as JournalStatus,
    reversalOfEntryId: entry.reversalOfEntryId ?? undefined,
    lines: (linesByEntry.get(entry.id) ?? []).map((line) => ({
      accountCode: codeByAccountId.get(line.accountId) ?? '000000',
      description: line.description ?? undefined,
      debitBaseMinor: line.debitBaseMinor,
      creditBaseMinor: line.creditBaseMinor,
      businessUnitId: line.businessUnitId ?? undefined,
      projectId: line.projectId ?? undefined,
      cashSettledAt: line.cashSettledAt?.toISOString(),
    })),
  }));
}

export function buildNominalActivityRows(params: {
  entries: JournalEntryRecord[];
  basis: AccountingBasis;
  businessUnitId?: string;
  dateRange?: { fromDate?: string; toDate?: string };
  settlementIds: Set<string>;
  nameByCode: Map<string, string>;
  unitNameById: Map<string, string>;
}) {
  return params.entries
    .filter((entry) => {
      if (entry.status !== 'posted' && entry.status !== 'reversed') {
        return false;
      }

      if (params.basis === 'cash' && params.settlementIds.has(entry.id)) {
        return true;
      }

      if (params.dateRange?.fromDate && entry.entryDate < params.dateRange.fromDate) {
        return false;
      }

      if (params.dateRange?.toDate && entry.entryDate > params.dateRange.toDate) {
        return false;
      }

      return true;
    })
    .flatMap((entry) =>
      entry.lines
        .filter((line) => {
          if (params.businessUnitId && line.businessUnitId !== params.businessUnitId) {
            return false;
          }

          if (params.basis === 'cash' && !params.settlementIds.has(entry.id) && !line.cashSettledAt) {
            return false;
          }

          return true;
        })
        .map((line) => ({
          entryId: entry.id,
          voucherType: entry.voucherType,
          voucherNo: entry.voucherNo,
          date: entry.entryDate,
          reference: entry.reference ?? '',
          accountCode: line.accountCode,
          accountName: params.nameByCode.get(line.accountCode) ?? line.accountCode,
          businessUnitName: line.businessUnitId
            ? (params.unitNameById.get(line.businessUnitId) ?? 'Shared')
            : 'Shared',
          description: line.description ?? entry.memo ?? '',
          debit: minorToNumber(line.debitBaseMinor),
          credit: minorToNumber(line.creditBaseMinor),
        }))
    );
}
