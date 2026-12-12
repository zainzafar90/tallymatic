import type { TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { ledgerActivityLines } from './ledger-activity.query.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function buildLedgerActivityReport(
  tx: TezAccountTx, req: ReportRunRequest, variant: string, canViewBanks: boolean
): Promise<ReportExecutionResult> {
  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);
  const filteredLines = await ledgerActivityLines(tx, req, canViewBanks);
  const dateColumn = req.basis === 'cash'
    ? { key: 'date', label: 'Voucher Date', type: 'string' as const }
    : { key: 'date', label: 'Date', type: 'string' as const };

  if (variant === 'journal_day_book') {
    const byEntry = new Map<string, { je: typeof filteredLines[number]; lines: number; debit: bigint; credit: bigint }>();

    for (const l of filteredLines) {
      const prev = byEntry.get(l.journalEntryId) ?? { je: l, lines: 0, debit: 0n, credit: 0n };

      byEntry.set(l.journalEntryId, {
        je: prev.je, lines: prev.lines + 1,
        debit: prev.debit + l.debitBaseMinor,
        credit: prev.credit + l.creditBaseMinor,
      });
    }

    const rows = [...byEntry.values()].map(agg => {
      const { je } = agg;

      return {
        date: je.entryDate ?? '',
        voucher: je.voucherNo ?? '',
        type: je.voucherType ?? '',
        reference: je.reference ?? '',
        memo: je.memo ?? '',
        lines: agg.lines,
        totalDebit: minorToNumber(agg.debit, baseDigits),
        totalCredit: minorToNumber(agg.credit, baseDigits),
        status: je.status ?? '', currency: je.currency, rate: je.rate, reversal: je.reversal ? 'Yes' : 'No',
        createdAt: je.createdAt.toISOString(), postedAt: je.postedAt?.toISOString() ?? null,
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
        dateColumn,
        { key: 'voucher', label: 'Voucher #', type: 'string' },
        { key: 'type', label: 'Type', type: 'string' },
        { key: 'reference', label: 'Reference', type: 'string' },
        { key: 'memo', label: 'Memo', type: 'string' },
        { key: 'lines', label: 'Lines', type: 'number' },
        { key: 'totalDebit', label: 'Total Debit', type: 'number' },
        { key: 'totalCredit', label: 'Total Credit', type: 'number' },
        { key: 'status', label: 'Status', type: 'string' },
        { key: 'currency', label: 'Currency' }, { key: 'rate', label: 'Exchange Rate' },
        { key: 'reversal', label: 'Reversal' }, { key: 'createdAt', label: 'Created (UTC)' }, { key: 'postedAt', label: 'Posted (UTC)' },
      ],
      rows,
      totals: { vouchers: rows.length },
    };
  }

  const rows = filteredLines.map(l => ({
    date: l.entryDate, voucher: l.voucherNo, code: l.code, account: l.account, description: l.description ?? l.memo ?? '',
    debit: minorToNumber(l.debitBaseMinor, baseDigits), credit: minorToNumber(l.creditBaseMinor, baseDigits),
  }));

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
      dateColumn,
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
