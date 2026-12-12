import { and, eq, lte } from 'drizzle-orm';
import { computeSalesCommission } from '@tezaccount/accounting-core';
import { commissionPayouts as p, employees, journalEntries as j, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { commissionBasis, netCommissionSales } from '../workforce/commission-basis.query.js';
import { groupRows, reportTable } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

export async function commissionChanges(tx: TezAccountTx, req: ReportRunRequest) {
  const org = req.organizationId;
  const asOf = req.toDate ?? todayIsoDate();
  const posted = await tx.select({
    employee: p.employeeId, salesperson: employees.name, number: p.voucherNo, start: p.periodStart, end: p.periodEnd,
    posted: p.commissionMinor, rate: p.commissionRateBps, basis: p.taxBasis, date: j.entryDate,
  }).from(p)
    .innerJoin(employees, and(eq(employees.organizationId, org), eq(employees.id, p.employeeId)))
    .innerJoin(j, and(eq(j.organizationId, org), eq(j.id, p.accrualJournalEntryId)))
    .where(and(eq(p.organizationId, org), lte(j.entryDate, asOf),
      req.salespersonId ? eq(p.employeeId, req.salespersonId) : undefined))
    .orderBy(employees.code, p.periodStart, p.id);
  const sales = posted.length ? await netCommissionSales(tx, org, {
    employeeId: req.salespersonId, accrualDate: asOf,
    periodStart: posted.reduce((start, row) => row.start < start ? row.start : start, asOf),
  }) : [];
  const byEmployee = new Map(groupRows(sales, row => row.employee ?? '').map(group => [group[0].employee, group]));
  const rows = posted.flatMap(payout => {
    const matched = (byEmployee.get(payout.employee) ?? []).filter(sale => sale.date >= payout.start && sale.date <= payout.end);
    const { commissionMinor } = computeSalesCommission({
      ...commissionBasis(matched), commissionRateBps: payout.rate, taxBasis: payout.basis === 'inc_tax' ? 'inc_tax' : 'ex_tax',
    });

    if (payout.posted === commissionMinor && payout.end <= payout.date) {
      return [];
    }

    return [{
      salesperson: payout.salesperson, number: payout.number, date: payout.date, start: payout.start, end: payout.end,
      posted: minorToNumber(payout.posted), revised: minorToNumber(commissionMinor),
      variance: minorToNumber(commissionMinor - payout.posted),
    }];
  });

  return reportTable(req, [
    { key: 'salesperson', label: 'Salesperson' }, { key: 'number', label: 'Voucher #' }, { key: 'date', label: 'Accrued On' },
    { key: 'start', label: 'Period Start' }, { key: 'end', label: 'Period End' },
    { key: 'posted', label: 'Accrued', type: 'number' }, { key: 'revised', label: 'Recalculated', type: 'number' },
    { key: 'variance', label: 'Variance', type: 'number' },
  ], rows, { count: rows.length });
}
