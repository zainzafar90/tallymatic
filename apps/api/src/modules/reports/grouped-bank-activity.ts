import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import { accounts, accountSections, postDatedCheques as pdc, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { reportTable } from './report-table.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

type Leg = { accountId: string; date: string; debit: bigint; credit: bigint };

async function bankGroups(tx: TezAccountTx, req: ReportRunRequest, hideCost: boolean) {
  const org = req.organizationId;
  const filter = req.bankAccountIds ?? (req.bankAccountId ? [req.bankAccountId] : undefined);
  const banks = await tx.select({
    id: accounts.id, code: accounts.code, name: accounts.name, bank: accounts.bankName,
    section: accountSections.id, sectionCode: accountSections.code, sectionName: accountSections.name,
  }).from(accounts)
    .innerJoin(accountSections, and(eq(accountSections.organizationId, org), eq(accountSections.id, accounts.sectionId)))
    .where(and(eq(accounts.organizationId, org), eq(accounts.isBankOrCash, true), filter && inArray(accounts.id, filter)))
    .orderBy(accounts.code);
  const cheques = req.includePending ? await tx.select({
    id: pdc.bankAccountId, count: sql`count(*)`.mapWith(Number),
  }).from(pdc).where(and(
    eq(pdc.organizationId, org), inArray(pdc.status, ['received', 'presented']),
    hideCost ? eq(pdc.direction, 'PDCR') : undefined,
    req.toDate ? lte(pdc.chequeDate, req.toDate) : undefined, filter && inArray(pdc.bankAccountId, filter)
  )).groupBy(pdc.bankAccountId) : [];
  const pending = new Map(cheques.map(c => [c.id, c.count]));

  return banks.map(b => {
    const bank = b.bank?.trim();
    const section = req.bankGroup === 'section';
    const code = section ? b.sectionCode : b.code;
    const name = section ? b.sectionName : b.name;
    let id = section ? b.section : b.id;
    let label = code + ' · ' + name;

    if (req.bankGroup === 'bank' && bank) {
      id = 'bank:' + bank;
      label = bank;
    } else if (req.bankDisplay === 'name') {
      label = name;
    } else if (req.bankDisplay === 'code') {
      label = code;
    }

    return { account: b.id, id, label, pending: pending.get(b.id) ?? 0 };
  });
}

export async function groupedBankActivity(tx: TezAccountTx, req: ReportRunRequest, hideCost: boolean, lines: Leg[]) {
  const groups = new Map<string, { group: string; opening: bigint; incoming: bigint; outgoing: bigint; pending: number; entries: number }>();
  const banks = await bankGroups(tx, req, hideCost);
  const byAccount = new Map(banks.map(b => [b.account, b.id]));
  let count = 0;
  let total = 0n;

  for (const bank of banks) {
    const row = groups.get(bank.id) ?? { group: bank.label, opening: 0n, incoming: 0n, outgoing: 0n, pending: 0, entries: 0 };

    row.pending += bank.pending;
    groups.set(bank.id, row);
  }

  for (const line of lines) {
    const row = groups.get(byAccount.get(line.accountId) ?? '');

    if (!row) {
      throw new Error('Bank group missing for posted account');
    }

    if (req.includeOpening && req.fromDate && line.date < req.fromDate) {
      row.opening += line.debit - line.credit;
    } else {
      row.entries += 1;
      row.incoming += line.debit;
      row.outgoing += line.credit;
      count += 1;
      total += line.debit - line.credit;
    }
  }

  const columns: ReportExecutionResult['columns'] = [{ key: 'group', label: 'Group' }];

  if (req.includeOpening) {
    columns.push({ key: 'opening', label: 'Opening Balance', type: 'number' });
  }

  columns.push(
    { key: 'moneyIn', label: 'Money In', type: 'number' }, { key: 'moneyOut', label: 'Money Out', type: 'number' },
    { key: 'net', label: 'Net Movement', type: 'number' }
  );

  if (req.includeOpening) {
    columns.push({ key: 'closing', label: 'Closing Balance', type: 'number' });
  }

  if (req.includePending) {
    columns.push({ key: 'pendingPdcs', label: 'Pending PDCs', type: 'number' });
  }

  const rows = [...groups.values()].filter(g => g.entries || g.opening || g.pending).map(g => ({
    group: g.group, ...req.includeOpening ? { opening: minorToNumber(g.opening) } : {},
    moneyIn: minorToNumber(g.incoming), moneyOut: minorToNumber(g.outgoing), net: minorToNumber(g.incoming - g.outgoing),
    ...req.includeOpening ? { closing: minorToNumber(g.opening + g.incoming - g.outgoing) } : {},
    ...req.includePending ? { pendingPdcs: g.pending } : {},
  }));

  return reportTable(req, columns, rows, { count, total: minorToNumber(total) });
}
