import { asc, desc } from 'drizzle-orm';
import {
  accounts,
  businessUnits,
  depreciationRuns,
  fixedAssets,
  projects,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';

export async function getFixedAssetsOverview(db: TallymaticDb, organizationId: string) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [assetRows, runRows, acctRows, unitRows, projRows] = await Promise.all([
        tx.select().from(fixedAssets).orderBy(asc(fixedAssets.assetCode)),
        tx.select().from(depreciationRuns).orderBy(desc(depreciationRuns.periodYm), desc(depreciationRuns.createdAt)).limit(60),
        tx.select().from(accounts).orderBy(asc(accounts.code)),
        tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)),
        tx.select().from(projects).orderBy(asc(projects.code)),
      ]);
      const assetById = new Map(assetRows.map((a) => [a.id, a]));
      const activeAssets = assetRows.filter((a) => a.status !== 'disposed');
      const totalCost = activeAssets.reduce((s, a) => s + a.costMinor, 0n);
      const totalAccum = activeAssets.reduce((s, a) => s + a.accumulatedDepMinor, 0n);

      return {
        today: todayIsoDate(),
        currentPeriodYm: todayIsoDate().slice(0, 7),
        summary: {
          assetCount: assetRows.length,
          activeCount: assetRows.filter((a) => a.status === 'active').length,
          totalCost: minorToNumber(totalCost),
          totalAccumulatedDep: minorToNumber(totalAccum),
          totalNetBookValue: minorToNumber(totalCost - totalAccum),
        },
        assets: assetRows.map((a) => ({
          id: a.id,
          assetCode: a.assetCode,
          name: a.name,
          acquisitionDate: a.acquisitionDate,
          method: a.depreciationMethod,
          usefulLifeMonths: a.usefulLifeMonths,
          wdvRatePct: a.wdvRateBps / 100,
          cost: minorToNumber(a.costMinor),
          salvage: minorToNumber(a.salvageMinor),
          accumulatedDep: minorToNumber(a.accumulatedDepMinor),
          netBookValue: minorToNumber(a.costMinor - a.accumulatedDepMinor),
          lastDepreciationDate: a.lastDepreciationDate,
          disposalDate: a.disposalDate,
          disposalGainLoss: a.disposalGainLossMinor !== null ? minorToNumber(a.disposalGainLossMinor) : null,
          status: a.status,
        })),
        depreciationRuns: runRows.map((r) => ({
          id: r.id,
          assetCode: assetById.get(r.fixedAssetId)?.assetCode ?? 'ASSET',
          assetName: assetById.get(r.fixedAssetId)?.name ?? 'Asset',
          periodYm: r.periodYm,
          runDate: r.runDate,
          method: r.method,
          depreciation: minorToNumber(r.depreciationMinor),
          nbvAfter: minorToNumber(r.nbvAfterMinor),
        })),
        bankAccounts: acctRows.filter((a) => a.isBankOrCash && a.status === 'active').map((a) => ({ code: a.code, name: a.name })),
        businessUnits: unitRows.map((u) => ({ id: u.id, code: u.code, name: u.name })),
        projects: projRows.filter((p) => p.status === 'active').map((p) => ({ id: p.id, code: p.code, name: p.name })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
