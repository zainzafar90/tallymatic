import { and, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { accounts, journalEntries, journalLines, taxRates, taxRegions, type TezAccountTx } from '@tezaccount/db';
import { DomainError } from '../../infra/errors.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { groupRows, reportPeriod, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

export async function taxRatesReport(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  if (req.branchId) {
    throw new DomainError('Tax rate lists do not support a branch filter', 400, 'TAX_RATE_FILTER_UNSUPPORTED');
  }

  const type = variant.split('_')[0]?.toUpperCase() ?? '';
  const rates = await tx.select({
    code: taxRates.code, name: taxRates.name, regionCode: taxRegions.code, region: taxRegions.name,
    bps: taxRates.rateBps, additional: taxRates.additionalRateBps, nonFiler: taxRates.appliesToNonFiler, status: taxRates.status,
  }).from(taxRates)
    .leftJoin(taxRegions, and(eq(taxRegions.id, taxRates.regionId), eq(taxRegions.organizationId, req.organizationId)))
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
  const org = req.organizationId;
  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, org);
  const type = variant.startsWith('adt_') ? 'ADT' : 'FED';
  const code = type === 'ADT' ? NOMINAL_CODES.ADT_CONTROL : NOMINAL_CODES.FED_CONTROL;
  const original = alias(journalEntries, 'original_control_entry');
  const lines = await tx.select({
    date: journalEntries.entryDate, debit: journalLines.debitBaseMinor, credit: journalLines.creditBaseMinor,
    type: journalEntries.voucherType, voucher: journalEntries.voucherNo, line: journalLines.lineNo,
    reversalOf: original.voucherNo, rateCode: taxRates.code,
  }).from(journalLines)
    .innerJoin(journalEntries, and(eq(journalEntries.id, journalLines.journalEntryId), eq(journalEntries.organizationId, org)))
    .innerJoin(accounts, and(eq(accounts.id, journalLines.accountId), eq(accounts.organizationId, org)))
    .leftJoin(original, and(eq(original.id, journalEntries.reversalOfEntryId), eq(original.organizationId, org)))
    .leftJoin(taxRates, and(
      eq(taxRates.id, journalLines.taxRateId), eq(taxRates.organizationId, org),
      eq(taxRates.taxType, type), eq(taxRates.accountId, accounts.id)
    ))
    .where(and(
      eq(journalLines.organizationId, org), eq(accounts.code, code),
      req.branchId ? eq(journalEntries.branchId, req.branchId) : undefined,
      inArray(journalEntries.status, ['posted', 'reversed']), reportPeriod(journalEntries.entryDate, req)
    )).orderBy(journalEntries.entryDate, journalEntries.voucherNo, journalEntries.id, journalLines.lineNo);
  const columns = [
    { key: 'debit', label: 'Debit', type: 'number' }, { key: 'credit', label: 'Credit', type: 'number' },
    { key: 'netMovement', label: 'Net Movement', type: 'number' },
  ] as const;
  const rate = { key: 'rateCode', label: 'Rate Code' };

  function amounts(group: typeof lines) {
    const totals = {
      debit: sumMinor(group, l => l.debit, baseDigits), credit: sumMinor(group, l => l.credit, baseDigits),
      netMovement: sumMinor(group, l => l.credit - l.debit, baseDigits),
    };

    return totals;
  }

  if (variant.endsWith('_annual')) {
    const groups = groupRows(lines, l => l.date.slice(0, 7));

    return reportTable(req, [{ key: 'month', label: 'Month' }, ...columns],
      groups.map(group => ({ month: group[0].date.slice(0, 7), ...amounts(group) })), amounts(lines));
  }

  const totals = { ...amounts(lines), lines: lines.length, missingRateLinks: lines.filter(l => l.rateCode === null).length };

  if (variant.endsWith('_rate')) {
    const groups = groupRows(lines, l => l.rateCode ?? '');
    const rows = groups.map(group => ({
      rateCode: group[0].rateCode, lines: group.length, missingRateLinks: group[0].rateCode === null ? group.length : 0,
      ...amounts(group),
    }));

    return reportTable(req, [
      rate, { key: 'lines', label: 'Lines', type: 'number' },
      { key: 'missingRateLinks', label: 'Lines Without a Rate Link', type: 'number' }, ...columns,
    ], rows, totals);
  }

  return reportTable(req, [
    { key: 'date', label: 'Date' }, { key: 'type', label: 'Type' }, { key: 'voucher', label: 'Voucher #' },
    { key: 'line', label: 'Line', type: 'number' }, { key: 'reversalOf', label: 'Reversal of Voucher' }, rate, ...columns,
  ], lines.map(l => ({
    date: l.date, type: l.type, voucher: l.voucher, line: l.line,
    reversalOf: l.reversalOf, rateCode: l.rateCode, ...amounts([l]),
  })), totals);
}
