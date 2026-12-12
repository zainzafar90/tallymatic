import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import { computeTargetAttainmentPct } from '@tezaccount/accounting-core';
import { commissionPayouts, employees, journalEntries, salesOrders, salesTargets, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { commissionChanges } from './commission-changes.js';
import { commissionAttributionReport } from './product-attribution-report.js';
import { groupRows, reportPeriod, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';
import { salespersonDocuments, signedTotal, type SellerDocument } from './salesperson.query.js';

const seller = [{ key: 'code', label: 'Code' }, { key: 'salesperson', label: 'Salesperson' }];
const net = { key: 'total', label: 'Net Sales', type: 'number' } as const;
const count = { key: 'count', label: 'Invoices', type: 'number' } as const;
const commission = { key: 'commission', label: 'Invoice Estimate', type: 'number' } as const;
const period = [{ key: 'start', label: 'Period Start' }, { key: 'end', label: 'Period End' }];
const customer = { key: 'customer', label: 'Customer' };

function invoices(data: SellerDocument[]) {
  return data.filter(d => d.type === 'SI');
}

function performance(req: ReportRunRequest, variant: string, data: SellerDocument[]) {
  const coverage = variant === 'seller_coverage';
  const ranking = variant === 'seller_ranking';
  const groups = groupRows(data, row => row.employeeId + (coverage ? row.customerId : ''));
  const rows = groups.map(group => {
    const first = group[0];
    const sales = invoices(group);
    const credits = group.filter(row => row.type !== 'SI');
    const metrics = {
      code: first.code, salesperson: first.salesperson, count: sales.length, total: sumMinor(group, signedTotal),
    };

    if (coverage) {
      return { ...metrics, customer: first.customer, start: first.date, end: group.at(-1)?.date ?? first.date };
    }

    if (variant === 'commission_by_seller') {
      return { ...metrics, commission: sumMinor(sales, row => row.commission) };
    }

    const gross = sales.reduce((sum, row) => sum + row.amount, 0n);
    const average = sales.length ? (gross + BigInt(Math.floor(sales.length / 2))) / BigInt(sales.length) : 0n;

    return {
      ...metrics, customers: new Set(sales.map(s => s.customerId)).size,
      credits: sumMinor(credits, row => row.amount), gross: minorToNumber(gross),
      ...variant === 'seller_performance' ? { average: minorToNumber(average) } : {},
    };
  });
  const totals = { total: sumMinor(data, signedTotal) };

  if (coverage) {
    return reportTable(req, [...seller, customer, ...period, count, net], rows, totals);
  }

  if (variant === 'commission_by_seller') {
    return reportTable(req, [...seller, count, net, commission], rows, totals);
  }

  if (ranking) {
    rows.sort((a, b) => b.total - a.total || a.code.localeCompare(b.code));
  }

  return reportTable(req, [
    ...seller, count, { key: 'customers', label: 'Customers', type: 'number' },
    { key: 'gross', label: 'Gross Sales', type: 'number' }, { key: 'credits', label: 'Credits', type: 'number' }, net,
    ...variant === 'seller_performance' ? [{ key: 'average', label: 'Average Invoice', type: 'number' as const }] : [],
  ], rows, totals);
}

export async function workforceReport(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  const org = req.organizationId;
  const staff = and(eq(employees.organizationId, org), req.salespersonId ? eq(employees.id, req.salespersonId) : undefined);
  const identity = { code: employees.code, salesperson: employees.name };

  if (variant === 'commission_changes') {
    return commissionChanges(tx, req);
  }

  if (variant === 'commission_products' || variant === 'commission_seller_products') {
    return commissionAttributionReport(tx, req, variant === 'commission_seller_products');
  }

  if (variant === 'employee_rates') {
    const people = await tx.select({
      ...identity, rate: employees.commissionRateBps, eligible: employees.commissionEligible, status: employees.status,
    }).from(employees).where(staff).orderBy(employees.code);

    return reportTable(req, [
      ...seller, { key: 'status', label: 'Status' }, { key: 'eligible', label: 'Eligible' },
      { key: 'rate', label: 'Rate %', type: 'number' },
    ], people.map(p => ({ ...p, eligible: p.eligible ? 'Yes' : 'No', rate: p.rate / 100 })), { employees: people.length });
  }

  if (variant === 'seller_pipeline') {
    const o = salesOrders;
    const entries = await tx.select({
      ...identity, type: o.docType, status: o.status, currency: o.currencyCode, total: o.totalMinor,
    }).from(o).innerJoin(employees, and(staff, eq(o.salespersonId, employees.id)))
      .where(and(eq(o.organizationId, org), reportPeriod(o.docDate, req), inArray(o.status, ['in_progress', 'approved', 'partially_dispatched', 'dispatched', 'partially_invoiced'])))
      .orderBy(employees.code, o.docType, o.status, o.currencyCode);
    const rows = groupRows(entries, e => JSON.stringify([e.code, e.type, e.status, e.currency])).map(group => ({
      ...group[0], documents: group.length, total: sumMinor(group, e => e.total),
    }));

    return reportTable(req, [
      ...seller, { key: 'type', label: 'Type' }, { key: 'status', label: 'Status' }, { key: 'currency', label: 'Currency' },
      { key: 'documents', label: 'Documents', type: 'number' }, { key: 'total', label: 'Amount', type: 'number' },
    ], rows, { count: entries.length });
  }

  if (variant === 'commission_payable' || variant === 'commission_accruals') {
    const statement = variant === 'commission_accruals';
    const p = commissionPayouts;
    const payouts = await tx.select({
      ...identity, number: p.voucherNo, start: p.periodStart, end: p.periodEnd, paid: p.paidDate,
      rate: p.commissionRateBps, basis: p.salesBasisMinor, commission: p.commissionMinor, date: journalEntries.entryDate,
    }).from(p).innerJoin(employees, and(staff, eq(p.employeeId, employees.id)))
      .innerJoin(journalEntries, and(eq(journalEntries.organizationId, org), eq(journalEntries.id, p.accrualJournalEntryId)))
      .where(and(eq(p.organizationId, org), req.toDate ? lte(journalEntries.entryDate, req.toDate) : undefined, inArray(p.status, ['paid', 'accrued'])))
      .orderBy(employees.code, p.periodEnd, p.id);
    const open = payouts.filter(p => statement ? !req.fromDate || p.date >= req.fromDate : !p.paid || (req.toDate && p.paid > req.toDate));

    return reportTable(req, [
      ...seller, { key: 'date', label: 'Date' }, { key: 'number', label: 'Voucher #' }, ...period,
      { key: 'basis', label: 'Sales Basis', type: 'number' }, { key: 'ratePct', label: 'Rate %', type: 'number' },
      { key: 'commission', label: 'Commission', type: 'number' }, { key: 'paid', label: 'Paid Date' },
    ], open.map(({ paid, rate, ...row }) => ({
      ...row, ratePct: rate / 100, basis: minorToNumber(row.basis), commission: minorToNumber(row.commission),
      paid: req.toDate && paid && paid > req.toDate ? null : paid,
    })), {
      total: sumMinor(open, e => e.commission),
    });
  }

  if (variant === 'targets_actual') {
    const t = salesTargets;
    const targets = await tx.select({
      ...identity, employeeId: t.employeeId, start: t.startDate, end: t.endDate, target: t.revenueTargetMinor, goal: t.countTarget,
    }).from(t).innerJoin(employees, and(staff, eq(t.employeeId, employees.id)))
      .where(and(eq(t.organizationId, org), eq(t.status, 'active'),
        req.fromDate ? gte(t.endDate, req.fromDate) : undefined, req.toDate ? lte(t.startDate, req.toDate) : undefined))
      .orderBy(employees.code, t.startDate, t.id);
    const docs = await salespersonDocuments(tx, { ...req, fromDate: undefined, toDate: undefined });
    const byEmployee = new Map(groupRows(docs, d => d.employeeId).map(group => [group[0].employeeId, group]));
    const rows = targets.map(({ employeeId, target, ...t }) => {
      const matched = (byEmployee.get(employeeId) ?? []).filter(d => d.date >= t.start && d.date <= t.end);
      const actual = matched.reduce((sum, d) => sum + signedTotal(d), 0n);

      return {
        ...t, target: minorToNumber(target), achieved: minorToNumber(actual), count: invoices(matched).length,
        attainmentPct: computeTargetAttainmentPct(actual, target), commission: sumMinor(matched, d => d.commission),
      };
    });

    return reportTable(req, [
      ...seller, ...period, { key: 'target', label: 'Target', type: 'number' },
      { key: 'achieved', label: 'Actual Sales', type: 'number' },
      { key: 'attainmentPct', label: 'Attainment %', type: 'number' }, commission,
      { key: 'goal', label: 'Target Invoices', type: 'number' }, count,
    ], rows, { employees: new Set(targets.map(t => t.employeeId)).size });
  }

  const docs = await salespersonDocuments(tx, req);

  if (variant === 'seller_detail' || variant === 'commissions') {
    const data = variant === 'commissions' ? docs.filter(d => d.commission > 0n) : docs;
    const rows = data.map(d => ({
      date: d.date, invoiceNo: d.number, code: d.code, salesperson: d.salesperson, customer: d.customer, type: d.type,
      invoiceTotal: minorToNumber(signedTotal(d)), ratePct: d.rate / 100, commission: minorToNumber(d.commission),
    }));

    return reportTable(req, [
      ...seller, { key: 'date', label: 'Date' }, { key: 'type', label: 'Type' }, { key: 'invoiceNo', label: 'Invoice #' }, customer,
      { key: 'invoiceTotal', label: 'Invoice Total', type: 'number' }, { key: 'ratePct', label: 'Current Rate %', type: 'number' }, commission,
    ], rows, { entries: rows.length, total: sumMinor(data, d => d.commission) });
  }

  return performance(req, variant, docs);
}
