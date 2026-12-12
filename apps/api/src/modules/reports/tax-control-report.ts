import { and, eq, inArray } from 'drizzle-orm';
import { accounts, journalEntries, journalLines, taxRates, taxRegions, type TezAccountTx } from '@tezaccount/db';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { groupRows, reportPeriod, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

export async function taxRatesReport(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  const type = variant.split('_')[0]?.toUpperCase() ?? '';
  const rates = await tx.select({
    code: taxRates.code, name: taxRates.name, regionCode: taxRegions.code, region: taxRegions.name,
    bps: taxRates.rateBps, additional: taxRates.additionalRateBps, nonFiler: taxRates.appliesToNonFiler, status: taxRates.status,
  }).from(taxRates)
    .leftJoin(taxRegions, eq(taxRegions.id, taxRates.regionId))
    .where(and(
      eq(taxRates.organizationId, req.organizationId), eq(taxRates.taxType, type),
      req.regionCode ? eq(taxRegions.code, req.regionCode.toUpperCase()) : undefined,
      req.rateCode ? eq(taxRates.code, req.rateCode.toUpperCase()) : undefined
    )).orderBy(taxRegions.code, taxRates.code);

  return reportTable(req, [
    { key: 'code', label: 'Rate Code' }, { key: 'name', label: 'Description' },
    { key: 'regionCode', label: 'Region Code' }, { key: 'region', label: 'Region' },
    { key: 'rate', label: 'Rate %', type: 'number' }, { key: 'additional', label: 'Additional Rate %', type: 'number' },
    { key: 'nonFiler', label: 'Non-Filer' }, { key: 'status', label: 'Status' },
  ], rates.map(({ bps, additional, nonFiler, ...fields }) => ({
    ...fields, rate: bps / 100, additional: additional / 100, nonFiler: nonFiler ? 'Yes' : 'No',
  })), { count: rates.length });
}

export async function taxControlReport(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  const code = variant === 'adt_annual' ? NOMINAL_CODES.ADT_CONTROL : NOMINAL_CODES.FED_CONTROL;
  const lines = await tx.select({
    date: journalEntries.entryDate, debit: journalLines.debitBaseMinor, credit: journalLines.creditBaseMinor,
  }).from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.journalEntryId))
    .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(
      eq(journalLines.organizationId, req.organizationId), eq(accounts.code, code),
      inArray(journalEntries.status, ['posted', 'reversed']), reportPeriod(journalEntries.entryDate, req)
    )).orderBy(journalEntries.entryDate);
  const month = (l: typeof lines[number]) => l.date.slice(0, 7);

  function amounts(group: typeof lines) {
    const totals = {
      debit: sumMinor(group, l => l.debit), credit: sumMinor(group, l => l.credit), netMovement: sumMinor(group, l => l.credit - l.debit),
    };

    return totals;
  }

  return reportTable(req, [
    { key: 'month', label: 'Month' }, { key: 'debit', label: 'Debit', type: 'number' },
    { key: 'credit', label: 'Credit', type: 'number' }, { key: 'netMovement', label: 'Net Movement', type: 'number' },
  ], groupRows(lines, month).map(group => ({ month: month(group[0]), ...amounts(group) })), amounts(lines));
}
