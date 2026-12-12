import { groupRows, sumMinor } from './report-table.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

type GroupValue = { key: string; label: string; amount: bigint; scale?: number };

export function groupDetailRows<T>(
  req: ReportRunRequest, report: ReportExecutionResult, records: readonly T[],
  value: (row: T) => GroupValue, measure: 'total' | 'balance' | 'quantity' | 'unallocated' = 'total'
): ReportExecutionResult {
  if (!req.groupBy) {
    return report;
  }

  if (records.length !== report.rows.length) {
    throw new Error('Report rows do not match source records');
  }

  const entries = records.map((record, index) => ({ ...value(record), row: report.rows[index] }));
  const groups = groupRows(entries, e => e.key).sort(([a], [b]) =>
    a.label.localeCompare(b.label) || a.key.localeCompare(b.key)
  );
  const headers = {
    total: { key: 'groupTotal', label: 'Group Total' },
    balance: { key: 'groupTotal', label: 'Group Balance' },
    quantity: { key: 'groupTotal', label: 'Group Qty' },
    unallocated: { key: 'groupTotal', label: 'Group Unallocated' },
  };

  return {
    ...report,
    columns: [{ key: 'groupLabel', label: 'Group' }, { ...headers[measure], type: 'number' }, ...report.columns],
    rows: groups.flatMap(group => {
      const total = sumMinor(group, e => e.amount, group[0].scale);

      return group.map((e, index) => ({
        ...e.row, groupLabel: e.label, groupTotal: index === 0 ? total : null,
      }));
    }),
  };
}
