import { matchesSelection } from './report-selection.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { and, eq, inArray } from 'drizzle-orm';
import { accounts, journalEntries as entry, journalLines as line, projects, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { groupRows, reportPeriod, reportTable, sumMinor } from './report-table.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

const projectColumns = [{ key: 'code', label: 'Code' }, { key: 'project', label: 'Project' }];

export async function runProjectReport(tx: TezAccountTx, req: ReportRunRequest, variant: string, canViewBanks: boolean) {
  const org = req.organizationId;
  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, org);
  const scope = and(eq(projects.organizationId, org), req.projectId ? eq(projects.id, req.projectId) : undefined);

  if (variant === 'project_listing') {
    const list = await tx.select().from(projects).where(scope).orderBy(projects.code);

    return reportTable(req, [
      ...projectColumns, { key: 'start', label: 'Start Date' }, { key: 'end', label: 'End Date' },
      { key: 'budget', label: 'Budget', type: 'number' }, { key: 'status', label: 'Status' },
    ], list.map(p => ({
      code: p.code, project: p.name, start: p.startDate, end: p.endDate, budget: minorToNumber(p.budgetMinor, baseDigits), status: p.status,
    })), { projects: list.length });
  }

  const nominal = variant === 'project_activity';
  const opening = Boolean(req.includeOpening && req.fromDate);
  const account = nominal && canViewBanks ? undefined : eq(accounts.isBankOrCash, !nominal);
  const data = await tx.select({
    projectId: projects.id, code: projects.code, project: projects.name, date: entry.entryDate, voucher: entry.voucherNo,
    accountId: accounts.id, accountCode: accounts.code, account: accounts.name, description: line.description,
    debit: line.debitBaseMinor, credit: line.creditBaseMinor,
  }).from(line)
    .innerJoin(projects, and(scope, eq(projects.id, line.projectId)))
    .innerJoin(entry, and(eq(entry.organizationId, org), eq(entry.id, line.journalEntryId)))
    .innerJoin(accounts, and(eq(accounts.organizationId, org), eq(accounts.id, line.accountId)))
    .where(and(
      eq(line.organizationId, org), inArray(entry.status, ['posted', 'reversed']), account,
      reportPeriod(entry.entryDate, opening ? { ...req, fromDate: undefined } : req),
      req.branchId ? eq(line.branchId, req.branchId) : undefined,
      matchesSelection(accounts.id, req.bankAccountId, req.bankAccountIds),
      matchesSelection(accounts.sectionId, req.sectionId, req.sectionIds), matchesSelection(accounts.id, req.nominalId, req.nominalIds)
    )).orderBy(projects.code, accounts.code, entry.entryDate, entry.createdAt, entry.id, line.lineNo);
  const amounts = [
    nominal ? { key: 'debit', label: 'Debit', type: 'number' } : { key: 'debit', label: 'Money In', type: 'number' },
    nominal ? { key: 'credit', label: 'Credit', type: 'number' } : { key: 'credit', label: 'Money Out', type: 'number' },
  ] as const;
  const direction = (r: typeof data[number]) =>
    (variant !== 'project_payments' || r.credit > 0n) && (variant !== 'project_receipts' || r.debit > 0n);
  const selected = data.filter(r => direction(r) && (!req.fromDate || r.date >= req.fromDate));
  const totals = { debit: sumMinor(selected, r => r.debit, baseDigits), credit: sumMinor(selected, r => r.credit, baseDigits) };

  if (variant === 'project_cash_summary') {
    const rows = groupRows(selected, r => r.projectId).map(g => ({
      code: g[0].code, project: g[0].project,
      debit: sumMinor(g, r => r.debit, baseDigits), credit: sumMinor(g, r => r.credit, baseDigits), net: sumMinor(g, r => r.debit - r.credit, baseDigits),
    }));

    return reportTable(req, [...projectColumns, ...amounts, { key: 'net', label: 'Net', type: 'number' }], rows, totals);
  }

  const rows: ReportExecutionResult['rows'] = [];

  for (const group of groupRows(data, r => r.projectId + r.accountId)) {
    const { code, project, accountCode, account: name } = group[0];
    const identity = { code, project, accountCode, account: name };
    let balance = 0n;

    for (const r of group) {
      if (req.fromDate && r.date < req.fromDate) {
        balance += r.debit - r.credit;
      }
    }

    if (opening && balance !== 0n) {
      rows.push({
        ...identity, date: null, voucher: null, description: null, opening: minorToNumber(balance, baseDigits),
        debit: null, credit: null, balance: minorToNumber(balance, baseDigits),
      });
    }

    for (const r of group) {
      if (req.fromDate && r.date < req.fromDate) {
        continue;
      }

      balance += r.debit - r.credit;

      if (direction(r)) {
        rows.push({
          ...identity, date: r.date, voucher: r.voucher, description: r.description, ...opening ? { opening: null } : {},
          debit: minorToNumber(r.debit, baseDigits), credit: minorToNumber(r.credit, baseDigits), balance: minorToNumber(balance, baseDigits),
        });
      }
    }
  }

  return reportTable(req, [
    ...projectColumns, { key: 'accountCode', label: 'Nominal Code' }, { key: 'account', label: 'Account' },
    { key: 'date', label: 'Date' }, { key: 'voucher', label: 'Voucher #' }, { key: 'description', label: 'Description' },
    ...opening ? [{ key: 'opening', label: 'Brought Forward', type: 'number' as const }] : [],
    ...amounts, { key: 'balance', label: 'Running Balance', type: 'number' },
  ], rows, totals);
}
