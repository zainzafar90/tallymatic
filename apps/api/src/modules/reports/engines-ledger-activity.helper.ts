import { CASH_BASIS_VOUCHER_TYPES } from '@tallymatic/accounting-core';
import type { journalEntries, journalLines } from '@tallymatic/db';
import { minorToNumber, type VoucherType } from '@tallymatic/shared';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export function buildLedgerActivityReport(params: {
  req: ReportRunRequest;
  variant: string;
  entryRows: Array<typeof journalEntries.$inferSelect>;
  lineRows: Array<typeof journalLines.$inferSelect>;
  codeById: Map<string, string>;
  nameById: Map<string, string>;
}): ReportExecutionResult {
  const { req, variant, entryRows, lineRows, codeById, nameById } = params;
  const entryById = new Map(entryRows.map((e) => [e.id, e]));
  const filteredLines = lineRows.filter((l) => {
    const je = entryById.get(l.journalEntryId);

    if (!je || (je.status !== 'posted' && je.status !== 'reversed')) {
      return false;
    }

    if (req.basis === 'cash' && !l.cashSettledAt && !CASH_BASIS_VOUCHER_TYPES.has(je.voucherType as VoucherType)) {
      return false;
    }

    if (req.fromDate && je.entryDate < req.fromDate) {
      return false;
    }

    if (req.toDate && je.entryDate > req.toDate) {
      return false;
    }

    if (req.businessUnitId && l.businessUnitId !== req.businessUnitId) {
      return false;
    }

    if (req.branchId && l.branchId !== req.branchId) {
      return false;
    }

    if (req.projectId && l.projectId !== req.projectId) {
      return false;
    }

    return true;
  });

  if (variant === 'journal_day_book') {
    const byEntry = new Map<string, { lines: number; debit: bigint; credit: bigint }>();

    for (const l of filteredLines) {
      const prev = byEntry.get(l.journalEntryId) ?? { lines: 0, debit: 0n, credit: 0n };

      byEntry.set(l.journalEntryId, {
        lines: prev.lines + 1,
        debit: prev.debit + l.debitBaseMinor,
        credit: prev.credit + l.creditBaseMinor,
      });
    }

    const rows = [...byEntry.entries()].map(([entryId, agg]) => {
      const je = entryById.get(entryId);

      return {
        date: je?.entryDate ?? '',
        voucher: je?.voucherNo ?? '',
        type: je?.voucherType ?? '',
        reference: je?.reference ?? '',
        memo: je?.memo ?? '',
        lines: agg.lines,
        totalDebit: minorToNumber(agg.debit),
        totalCredit: minorToNumber(agg.credit),
        status: je?.status ?? '',
      };
    });

    return {
      engineId: req.engineId,
      title: 'Journal Day Book (Voucher Summary)',
      presetName: req.presetName ?? 'Journal Day Book',
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'date', label: 'Date', type: 'string' },
        { key: 'voucher', label: 'Voucher #', type: 'string' },
        { key: 'type', label: 'Type', type: 'string' },
        { key: 'reference', label: 'Reference', type: 'string' },
        { key: 'memo', label: 'Memo', type: 'string' },
        { key: 'lines', label: 'Lines', type: 'number' },
        { key: 'totalDebit', label: 'Total Debit', type: 'number' },
        { key: 'totalCredit', label: 'Total Credit', type: 'number' },
        { key: 'status', label: 'Status', type: 'string' },
      ],
      rows,
      totals: { vouchers: rows.length },
    };
  }

  const rows = filteredLines.map((l) => {
    const je = entryById.get(l.journalEntryId);

    return {
      date: je?.entryDate ?? '',
      voucher: je?.voucherNo ?? '',
      code: codeById.get(l.accountId) ?? '',
      account: nameById.get(l.accountId) ?? '',
      description: l.description ?? je?.memo ?? '',
      debit: minorToNumber(l.debitBaseMinor),
      credit: minorToNumber(l.creditBaseMinor),
    };
  });

  return {
    engineId: req.engineId,
    title: 'General Ledger — Nominal Activities',
    presetName: req.presetName ?? 'Nominal Activities',
    basis: req.basis,
    generatedAt: new Date().toISOString(),
    emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
    nextStepHint: rows.length === 0 ? 'Widen the date filter or post a voucher to populate ledger activity.' : undefined,
    hintCode: rows.length === 0 ? 'ledger_activity' : undefined,
    columns: [
      { key: 'date', label: 'Date', type: 'string' },
      { key: 'voucher', label: 'Voucher', type: 'string' },
      { key: 'code', label: 'Code', type: 'string' },
      { key: 'account', label: 'Account', type: 'string' },
      { key: 'description', label: 'Description', type: 'string' },
      { key: 'debit', label: 'Debit', type: 'number' },
      { key: 'credit', label: 'Credit', type: 'number' },
    ],
    rows,
    totals: { lines: rows.length },
  };
}
