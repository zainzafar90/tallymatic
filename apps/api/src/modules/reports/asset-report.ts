import { matchesSelection } from './report-selection.js';
import { and, eq, gte, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { depreciationRuns as run, fixedAssets as asset, journalEntries as entry, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { operationJournals } from './operation-journals.js';
import { reportPeriod, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

const assetColumns = [
  { key: 'code', label: 'Asset Code' }, { key: 'name', label: 'Asset Name' },
  { key: 'category', label: 'Category' }, { key: 'method', label: 'Method' },
];

export async function runAssetReport(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  const org = req.organizationId;
  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, org);
  const amount = (value: bigint) => minorToNumber(value, baseDigits);
  const filters = and(
    eq(asset.organizationId, org),
    matchesSelection(asset.category, req.assetCategory, req.assetCategories),
    matchesSelection(asset.depreciationMethod, req.depreciationMethod, req.depreciationMethods)
  );

  if (variant.startsWith('asset_depreciation')) {
    const records = await tx.select({
      code: asset.assetCode, name: asset.name, category: asset.category, method: run.method, period: run.periodYm,
      date: run.runDate, depreciation: run.depreciationMinor, nbv: run.nbvAfterMinor, voucher: entry.voucherNo, entryId: entry.id,
    }).from(run)
      .innerJoin(asset, and(eq(asset.id, run.fixedAssetId), filters))
      .innerJoin(entry, and(eq(entry.id, run.journalEntryId), eq(entry.organizationId, org), eq(entry.status, 'posted')))
      .where(and(eq(run.organizationId, org), reportPeriod(run.runDate, req), req.branchId ? eq(entry.branchId, req.branchId) : undefined))
      .orderBy(run.runDate, run.periodYm, asset.assetCode);

    if (variant === 'asset_depreciation_journals') {
      return operationJournals(tx, req, new Map(records.map(r => [r.entryId, r.code + ' · ' + r.period])), baseDigits);
    }

    return reportTable(req, [
      ...assetColumns, { key: 'period', label: 'Period' }, { key: 'date', label: 'Run Date' }, { key: 'voucher', label: 'Voucher #' },
      { key: 'opening', label: 'Opening Book Value', type: 'number' }, { key: 'depreciation', label: 'Depreciation', type: 'number' },
      { key: 'nbv', label: 'Net Book Value', type: 'number' },
    ], records.map(r => ({
      code: r.code, name: r.name, category: r.category, method: r.method, period: r.period, date: r.date, voucher: r.voucher,
      opening: amount(r.nbv + r.depreciation), depreciation: amount(r.depreciation), nbv: amount(r.nbv),
    })), { count: records.length, total: sumMinor(records, r => r.depreciation, baseDigits) });
  }

  if (variant.startsWith('asset_disposal')) {
    const records = await tx.select({ asset, entryId: entry.id, voucher: entry.voucherNo }).from(asset)
      .innerJoin(entry, and(eq(entry.id, asset.disposalJournalEntryId), eq(entry.organizationId, org), eq(entry.status, 'posted')))
      .where(and(filters, eq(asset.status, 'disposed'), isNotNull(asset.disposalDate), reportPeriod(asset.disposalDate, req),
        req.branchId ? eq(entry.branchId, req.branchId) : undefined))
      .orderBy(asset.disposalDate, asset.assetCode);

    if (variant === 'asset_disposal_journals') {
      return operationJournals(tx, req, new Map(records.map(r => [r.entryId, r.asset.assetCode + ' · ' + r.asset.name])), baseDigits);
    }

    return reportTable(req, [
      ...assetColumns, { key: 'date', label: 'Disposal Date' }, { key: 'voucher', label: 'Voucher #' },
      { key: 'cost', label: 'Cost', type: 'number' }, { key: 'accumDep', label: 'Accum Dep', type: 'number' },
      { key: 'nbv', label: 'Net Book Value', type: 'number' }, { key: 'proceeds', label: 'Proceeds', type: 'number' },
      { key: 'gainLoss', label: 'Gain / Loss', type: 'number' },
    ], records.map(({ asset: a, voucher }) => ({
      code: a.assetCode, name: a.name, category: a.category, method: a.depreciationMethod, date: a.disposalDate, voucher,
      cost: amount(a.costMinor), accumDep: amount(a.accumulatedDepMinor), nbv: amount(a.costMinor - a.accumulatedDepMinor),
      proceeds: a.disposalProceedsMinor === null ? null : amount(a.disposalProceedsMinor),
      gainLoss: a.disposalGainLossMinor === null ? null : amount(a.disposalGainLossMinor),
    })), { assets: records.length, total: sumMinor(records, r => r.asset.disposalProceedsMinor ?? 0n, baseDigits) });
  }

  const selected = await tx.select().from(asset)
    .where(and(filters, req.branchId ? eq(asset.branchId, req.branchId) : undefined,
      req.toDate ? lte(asset.acquisitionDate, req.toDate) : undefined,
      req.fromDate ? or(isNull(asset.disposalDate), gte(asset.disposalDate, req.fromDate)) : undefined))
    .orderBy(asset.assetCode);
  const byId = new Map(selected.map(a => [a.id, {
    ...a, accumulatedDepMinor: a.openingAccumulatedDepMinor, lastDepreciationDate: null as string | null,
    disposalDate: req.toDate && a.disposalDate && a.disposalDate > req.toDate ? null : a.disposalDate,
  }]));
  const runs = await tx.select({ id: run.fixedAssetId, date: run.runDate, amount: run.depreciationMinor }).from(run)
    .innerJoin(asset, and(eq(asset.id, run.fixedAssetId), filters))
    .innerJoin(entry, and(eq(entry.id, run.journalEntryId), eq(entry.organizationId, org), eq(entry.status, 'posted')))
    .where(and(eq(run.organizationId, org), req.toDate ? lte(run.runDate, req.toDate) : undefined))
    .orderBy(run.runDate);

  for (const r of runs) {
    const item = byId.get(r.id);

    if (item) {
      item.accumulatedDepMinor += r.amount;
      item.lastDepreciationDate = r.date;

      if (req.fromDate && r.date < req.fromDate) {
        item.openingAccumulatedDepMinor += r.amount;
      }
    }
  }

  const assets = [...byId.values()].map(a => {
    const status = a.accumulatedDepMinor >= a.costMinor - a.salvageMinor ? 'fully_depreciated' : 'active';

    return { ...a, status: a.disposalDate ? 'disposed' : status };
  });
  const details = variant === 'asset_details';

  return reportTable(req, [
    ...assetColumns, { key: 'acquired', label: 'Acquired' }, { key: 'cost', label: 'Cost', type: 'number' },
    { key: 'openingDep', label: 'Opening Dep', type: 'number' }, { key: 'accumDep', label: 'Accum Dep', type: 'number' },
    { key: 'nbv', label: 'Net Book Value', type: 'number' }, { key: 'status', label: 'Status' },
    ...details ? [
      { key: 'salvage', label: 'Salvage Value', type: 'number' }, { key: 'life', label: 'Useful Life (Months)', type: 'number' },
      { key: 'rate', label: 'WDV Rate %', type: 'number' }, { key: 'last', label: 'Last Depreciation' }, { key: 'disposed', label: 'Disposal Date' },
    ] as const : [],
  ], assets.map(a => ({
    code: a.assetCode, name: a.name, category: a.category, method: a.depreciationMethod, acquired: a.acquisitionDate,
    cost: amount(a.costMinor), openingDep: amount(a.openingAccumulatedDepMinor), accumDep: amount(a.accumulatedDepMinor),
    nbv: amount(a.costMinor - a.accumulatedDepMinor), status: a.status,
    ...details ? {
      salvage: amount(a.salvageMinor), life: a.usefulLifeMonths, rate: a.depreciationMethod === 'wdv' ? a.wdvRateBps / 100 : null,
      last: a.lastDepreciationDate, disposed: a.disposalDate,
    } : {},
  })), { assets: assets.length });
}
