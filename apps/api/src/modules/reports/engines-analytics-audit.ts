import { desc } from 'drizzle-orm';
import { buildMonthlyCrosstab, type MonthlyMetricPoint } from '@tezaccount/accounting-core';
import {
  accounts,
  auditLogs,
  customers,
  journalEntries,
  journalLines,
  salesInvoices,
  supplierBills,
  suppliers,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber, resolveReportVariant } from '@tezaccount/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

const MONTH_KEYS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as const;

export async function runAnalyticsAndAuditEngine(
  tx: TezAccountTx,
  req: ReportRunRequest,
  canViewBanks = true
): Promise<ReportExecutionResult> {
  if (req.engineId === 'governance_audit') {
    const logs = await tx.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(200);
    const rows = logs.map((l) => ({
      timestamp: l.createdAt.toISOString(),
      eventType: l.eventType,
      entityType: l.entityType,
      actor: l.actorId ?? 'system',
      entityId: l.entityId ?? '-',
    }));

    return {
      engineId: req.engineId,
      title: 'Audit Trail & User Access Logs',
      presetName: req.presetName ?? 'Log List Report',
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'timestamp', label: 'Timestamp', type: 'string' },
        { key: 'eventType', label: 'Event', type: 'string' },
        { key: 'entityType', label: 'Entity', type: 'string' },
        { key: 'actor', label: 'Actor', type: 'string' },
        { key: 'entityId', label: 'Entity ID', type: 'string' },
      ],
      rows,
      totals: { events: rows.length },
    };
  }

  const variant = resolveReportVariant(req.engineId, req.presetName);
  const effectiveDataset = variant === 'bills_pivot' ? 'purchases' : req.dataset;
  const targetYear = req.year ?? Number(todayIsoDate().slice(0, 4));
  let points: MonthlyMetricPoint[];
  let measureTwoLabel = 'Collected';

  if (effectiveDataset === 'purchases') {
    measureTwoLabel = 'Tax Total';
    const [suppRows, billRows] = await Promise.all([tx.select().from(suppliers), tx.select().from(supplierBills)]);
    const suppById = new Map(suppRows.map((s) => [s.id, s.businessName]));

    points = billRows
      .filter((b) => b.status !== 'voided' && b.origin !== 'opening_balance')
      .map((b) => {
        const sign = b.docType === 'VC' ? -1n : 1n;

        return {
          date: b.billDate,
          groupKey: b.supplierId,
          groupLabel: suppById.get(b.supplierId) ?? 'Supplier',
          measureOneMinor: b.totalMinor * sign,
          measureTwoMinor: b.taxMinor * sign,
        };
      });
  } else if (effectiveDataset === 'bank' || effectiveDataset === 'nominal') {
    measureTwoLabel = 'Credits';
    const [acctRows, entryRows, lineRows] = await Promise.all([
      tx.select().from(accounts),
      tx.select().from(journalEntries),
      tx.select().from(journalLines),
    ]);
    const acctById = new Map(acctRows.map((a) => [a.id, a]));
    const entryById = new Map(entryRows.filter((e) => e.status === 'posted' || e.status === 'reversed').map((e) => [e.id, e]));

    points = lineRows
      .filter((l) => {
        const je = entryById.get(l.journalEntryId);
        const acct = acctById.get(l.accountId);

        if (!je || !acct) {
          return false;
        }

        if (effectiveDataset === 'bank') {
          return acct.isBankOrCash;
        }

        return canViewBanks || !acct.isBankOrCash;
      })
      .map((l) => {
        const je = entryById.get(l.journalEntryId);
        const acct = acctById.get(l.accountId);

        return {
          date: je?.entryDate ?? '',
          groupKey: acct?.code ?? l.accountId,
          groupLabel: acct ? `${acct.code} · ${acct.name}` : l.accountId,
          measureOneMinor: l.debitBaseMinor,
          measureTwoMinor: l.creditBaseMinor,
        };
      });
  } else {
    const [custRows, invRows] = await Promise.all([tx.select().from(customers), tx.select().from(salesInvoices)]);
    const custById = new Map(custRows.map((c) => [c.id, c.businessName]));

    points = invRows
      .filter((i) => i.status !== 'voided' && i.origin !== 'opening_balance' && i.reference !== 'OPENING-BALANCE')
      .map((i) => {
        const sign = i.docType === 'SC' ? -1n : 1n;

        return {
          date: i.invoiceDate,
          groupKey: i.customerId,
          groupLabel: custById.get(i.customerId) ?? 'Customer',
          measureOneMinor: i.totalMinor * sign,
          measureTwoMinor: (i.docType === 'SC' ? 0n : i.paidMinor),
        };
      });
  }

  const pivot = buildMonthlyCrosstab(points, targetYear);
  const rows = pivot.map((r) => {
    const row: Record<string, string | number | null> = { party: r.groupLabel };

    MONTH_KEYS.forEach((mk, idx) => {
      row[mk] = minorToNumber(r.monthsOneMinor[idx] ?? 0n);
    });
    row.annual = minorToNumber(r.annualOneMinor);
    row.measureTwo = minorToNumber(r.annualTwoMinor);

    return row;
  });

  return {
    engineId: req.engineId,
    title: `Analytical 12-Month Pivot (${targetYear} · ${effectiveDataset})`,
    titleParams: { year: String(targetYear), dataset: effectiveDataset },
    presetName: req.presetName ?? 'Sales Data',
    basis: req.basis,
    generatedAt: new Date().toISOString(),
    emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
    columns: [
      { key: 'party', label: 'Dimension', type: 'string' },
      ...MONTH_KEYS.map((mk) => ({ key: mk, label: mk.toUpperCase(), type: 'number' as const })),
      { key: 'annual', label: 'Annual Total', type: 'number' },
      { key: 'measureTwo', label: measureTwoLabel, type: 'number' },
    ],
    rows,
    totals: { rows: rows.length },
  };
}
