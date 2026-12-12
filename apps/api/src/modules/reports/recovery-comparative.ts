import { and, eq, inArray, sql } from 'drizzle-orm';
import { customers, salesInvoices as invoices, salesReceipts as receipts, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { comparativePeriods, comparisonColumns, comparisonDates } from './finance-profit.js';
import { masterFieldFilter } from './master-field-filter.js';
import { reportPeriod, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';
import { salesWhere } from './sales-register.query.js';

const customer = { id: customers.id, account: customers.accountNumber, party: customers.businessName };

async function periodActivity(tx: TezAccountTx, req: ReportRunRequest) {
  const { organizationId, customerIds, partyId } = req;
  const tenant = eq(customers.organizationId, organizationId);
  const sales = await tx.select({
    ...customer,
    netSales: sql`sum(case when ${invoices.docType} = 'SC' then -${invoices.totalMinor} else ${invoices.totalMinor} end)`.mapWith(BigInt),
  }).from(invoices).innerJoin(customers, and(tenant, eq(customers.id, invoices.customerId)))
    .where(salesWhere(req)).groupBy(customers.id);
  const recovery = await tx.select({
    ...customer, cash: sql`sum(${receipts.cashAmountMinor})`.mapWith(BigInt),
    wht: sql`sum(${receipts.whtAmountMinor})`.mapWith(BigInt), settled: sql`sum(${receipts.totalSettledMinor})`.mapWith(BigInt),
  }).from(receipts).innerJoin(customers, and(tenant, eq(customers.id, receipts.customerId)))
    .where(and(
      eq(receipts.organizationId, organizationId), eq(receipts.status, 'posted'), reportPeriod(receipts.receiptDate, req),
      masterFieldFilter(customers.customFields, req), partyId ? eq(receipts.customerId, partyId) : undefined,
      customerIds ? inArray(receipts.customerId, customerIds) : undefined
    )).groupBy(customers.id);
  const activity = new Map(sales.map(row => [row.id, { ...row, cash: 0n, wht: 0n, settled: 0n }]));

  for (const row of recovery) {
    activity.set(row.id, { ...row, netSales: activity.get(row.id)?.netSales ?? 0n });
  }

  return activity;
}

const measures = [
  { key: 'netSales', label: 'Net Sales' }, { key: 'comparisonSales', label: 'Comparison Net Sales' },
  { key: 'salesChange', label: 'Net Sales Change' }, { key: 'cash', label: 'Cash Amount' },
  { key: 'wht', label: 'WHT' }, { key: 'settled', label: 'Settled' },
  { key: 'comparisonCash', label: 'Comparison Cash' }, { key: 'comparisonWht', label: 'Comparison WHT' },
  { key: 'comparisonSettled', label: 'Comparison Settled' }, { key: 'settledChange', label: 'Settled Change' },
] as const;

export async function recoveryComparative(tx: TezAccountTx, req: ReportRunRequest, digits: number) {
  const periods = comparativePeriods(req);
  const dates = comparisonDates(periods);
  const current = await periodActivity(tx, { ...req, ...periods });
  const comparison = await periodActivity(tx, { ...req, fromDate: periods.compareFromDate, toDate: periods.compareToDate });
  const parties = new Map([...comparison, ...current]);
  const zero = { netSales: 0n, cash: 0n, wht: 0n, settled: 0n };
  const rows = [...parties.values()].sort((a, b) => a.account.localeCompare(b.account)).map(({ id, account, party }) => {
    const a = current.get(id) ?? zero;
    const b = comparison.get(id) ?? zero;

    return {
      account, party, netSales: a.netSales, comparisonSales: b.netSales, salesChange: a.netSales - b.netSales,
      cash: a.cash, wht: a.wht, settled: a.settled, comparisonCash: b.cash, comparisonWht: b.wht,
      comparisonSettled: b.settled, settledChange: a.settled - b.settled,
    };
  });
  const sum = (key: typeof measures[number]['key']) => sumMinor(rows, row => row[key], digits);
  const totals = {
    ...periods, netSales: sum('netSales'), comparisonSales: sum('comparisonSales'), salesChange: sum('salesChange'),
    cash: sum('cash'), wht: sum('wht'), settled: sum('settled'), comparisonCash: sum('comparisonCash'),
    comparisonWht: sum('comparisonWht'), comparisonSettled: sum('comparisonSettled'), settledChange: sum('settledChange'),
  };

  return reportTable(req, [
    { key: 'account', label: 'Account #' }, { key: 'party', label: 'Customer' },
    ...measures.map(column => ({ ...column, type: 'number' as const })), ...comparisonColumns,
  ], rows.map(row => ({
    ...dates, account: row.account, party: row.party, ...Object.fromEntries(measures.map(({ key }) => [key, minorToNumber(row[key], digits)])),
  })), totals);
}
