import {
  CASH_BASIS_VOUCHER_TYPES, forEachSettledCashLine, type CashBasisSettlementLink,
  type JournalEntryRecord, type JournalLineInput, type StatementFilterOptions,
} from '@tezaccount/accounting-core';
import type { journalEntries, journalLines } from '@tezaccount/db';
import { minorToNumber, type JournalStatus, type VoucherType } from '@tezaccount/shared';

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

function settledLines(lines: JournalLineInput[], settlement: CashBasisSettlementLink, options: StatementFilterOptions) {
  const scaled = new Map<JournalLineInput, JournalLineInput>();

  forEachSettledCashLine(lines, settlement, (line, debitBaseMinor, creditBaseMinor) => {
    if (debitBaseMinor || creditBaseMinor) {
      scaled.set(line, { ...line, debitBaseMinor, creditBaseMinor });
    }
  }, options.businessUnitId, options.projectId);

  /* Restore Journal Entry order after grouped scaling. */
  return lines.flatMap(line => scaled.get(line) ?? []);
}

export function buildNominalActivityRows(params: StatementFilterOptions & {
  entries: JournalEntryRecord[];
  nameByCode: Map<string, string>;
  unitNameById: Map<string, string>;
}) {
  const settlements = new Map(params.cashSettlements?.map(link => [link.journalEntryId, link]));

  return params.entries.flatMap(entry => {
    if (entry.status !== 'posted' && entry.status !== 'reversed') {
      return [];
    }

    const settlement = params.basis === 'cash' ? settlements.get(entry.id) : undefined;
    let lines: JournalLineInput[];

    if (settlement) {
      lines = settledLines(entry.lines, settlement, params);
    } else {
      if ((params.fromDate && entry.entryDate < params.fromDate) || (params.toDate && entry.entryDate > params.toDate)) {
        return [];
      }

      lines = entry.lines.filter(line =>
        (!params.businessUnitId || line.businessUnitId === params.businessUnitId) &&
        (!params.projectId || line.projectId === params.projectId) &&
        (params.basis !== 'cash' || line.cashSettledAt || CASH_BASIS_VOUCHER_TYPES.has(entry.voucherType))
      );
    }

    return lines.map(line => ({
      entryId: entry.id,
      voucherType: entry.voucherType,
      voucherNo: entry.voucherNo,
      date: entry.entryDate,
      reference: entry.reference ?? '',
      accountCode: line.accountCode,
      accountName: params.nameByCode.get(line.accountCode) ?? line.accountCode,
      businessUnitName: line.businessUnitId ? (params.unitNameById.get(line.businessUnitId) ?? 'Shared') : 'Shared',
      description: line.description ?? entry.memo ?? '',
      debit: minorToNumber(line.debitBaseMinor),
      credit: minorToNumber(line.creditBaseMinor),
    }));
  });
}
