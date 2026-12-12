import { matchesSelection } from './report-selection.js';
import { and, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { accounts, journalEntries as entry, journalLines as line, projects, supplierBills, suppliers, type TezAccountTx } from '@tezaccount/db';
import type { AnalyticalPreset } from '@tezaccount/shared';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import type { AnalyticalPoint } from './analytical-crosstab.js';
import { documentConditions } from './analytical-documents.query.js';
import { reportPeriod } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

export async function ledgerPoints(
  tx: TezAccountTx, req: ReportRunRequest, pivot: AnalyticalPreset, canViewBanks: boolean
): Promise<AnalyticalPoint[]> {
  const { source } = pivot;
  const org = req.organizationId;
  const bank = source === 'bank';
  const bills = source === 'billNominals';
  const payment = source === 'bankPayments';
  const voucher = payment || source === 'bankReceipts';
  const project = source === 'projectProfit';
  const profit = source === 'profit' || project;
  const bankEntries = tx.select({ id: line.journalEntryId }).from(line)
    .innerJoin(accounts, and(eq(accounts.organizationId, org), eq(accounts.id, line.accountId)))
    .where(and(eq(line.organizationId, org), eq(accounts.isBankOrCash, true),
      matchesSelection(line.accountId, req.bankAccountId, req.bankAccountIds)));
  const types = payment ? ['EP'] : ['ER'];
  const voucherEntries = tx.select({ id: entry.id }).from(entry)
    .where(and(eq(entry.organizationId, org), inArray(entry.voucherType, types)));
  const nominal = and(
    matchesSelection(accounts.sectionId, req.sectionId, req.sectionIds),
    matchesSelection(accounts.id, req.nominalId, req.nominalIds)
  );
  const rows = await tx.select({
    date: entry.entryDate, id: accounts.id, code: accounts.code, name: accounts.name,
    category: accounts.category, debit: line.debitBaseMinor, credit: line.creditBaseMinor,
    supplier: suppliers.businessName, supplierId: suppliers.id, projectName: projects.name, projectId: projects.id,
  }).from(line)
    .innerJoin(entry, and(eq(entry.id, line.journalEntryId), eq(entry.organizationId, org)))
    .innerJoin(accounts, and(eq(accounts.id, line.accountId), eq(accounts.organizationId, org)))
    .leftJoin(supplierBills, and(eq(supplierBills.journalEntryId, entry.id), eq(supplierBills.organizationId, org), bills ? undefined : sql`false`))
    .leftJoin(suppliers, and(eq(suppliers.id, supplierBills.supplierId), eq(suppliers.organizationId, org)))
    .leftJoin(projects, and(eq(projects.id, line.projectId), eq(projects.organizationId, org)))
    .where(and(
      nominal, eq(line.organizationId, org), reportPeriod(entry.entryDate, req),
      inArray(entry.status, bills ? ['posted'] : ['posted', 'reversed']),
      bills ? and(documentConditions(req, false), ne(accounts.code, NOMINAL_CODES.TRADE_CREDITORS)) : undefined,
      voucher ? and(inArray(entry.id, bankEntries), or(inArray(entry.voucherType, types), inArray(entry.reversalOfEntryId, voucherEntries))) : undefined,
      bank ? matchesSelection(line.accountId, req.bankAccountId, req.bankAccountIds) : undefined,
      bank || voucher || !canViewBanks ? eq(accounts.isBankOrCash, bank) : undefined,
      source === 'expenses' ? eq(accounts.category, 'expense') : undefined,
      profit ? inArray(accounts.category, ['income', 'expense']) : undefined,
      project ? eq(projects.id, line.projectId) : undefined, req.projectId ? eq(line.projectId, req.projectId) : undefined
    ));

  return rows.map(r => {
    const bySupplier = pivot.group === 'partyNominal';
    const key = bySupplier ? r.supplierId : r.projectId;
    const name = bySupplier ? r.supplier : r.projectName;
    const split = bySupplier || project;
    const net = profit ? r.credit - r.debit : r.debit - r.credit;

    return {
      date: r.date, groupKey: split ? key + r.id : r.id,
      groupLabel: (split ? name + ' · ' : '') + r.code + ' · ' + r.name,
      category: profit ? r.category : undefined,
      values: { debit: r.debit, credit: r.credit, net },
    };
  });
}
