import { and, gte, lte, type Column } from 'drizzle-orm';
import { minorToNumber, REPORT_ENGINES, resolveReportVariant } from '@tezaccount/shared';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export function reportPeriod(date: Column, req: Pick<ReportRunRequest, 'fromDate' | 'toDate'>) {
  return and(req.fromDate ? gte(date, req.fromDate) : undefined, req.toDate ? lte(date, req.toDate) : undefined);
}

export function reportTable(
  req: ReportRunRequest,
  columns: ReportExecutionResult['columns'],
  rows: ReportExecutionResult['rows'],
  totals: ReportExecutionResult['totals']
): ReportExecutionResult {
  const variant = resolveReportVariant(req.engineId, req.presetName);
  const engine = REPORT_ENGINES.find(e => e.id === req.engineId);
  const title = engine?.presets.find(p => p.variant === variant)?.label ?? variant;

  return {
    engineId: req.engineId, title, presetName: title, basis: req.basis, generatedAt: new Date().toISOString(),
    emptyReason: rows.length ? 'ok' : 'empty_period', columns, rows, totals,
  };
}

export function groupRows<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, [T, ...T[]]>();

  for (const row of rows) {
    const id = key(row);
    const group = groups.get(id);

    if (group) {
      group.push(row);
    } else {
      groups.set(id, [row]);
    }
  }

  return [...groups.values()];
}

export function sumMinor<T>(rows: T[], select: (row: T) => bigint, scale = 2) {
  return minorToNumber(rows.reduce((sum, row) => sum + select(row), 0n), scale);
}
