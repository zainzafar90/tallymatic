import { asc, desc } from 'drizzle-orm';
import {
  accounts,
  branches,
  businessUnits,
  depreciationRuns,
  fixedAssets,
  projects,
  supplierBills,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { hasActorPermission, todayIsoDate } from '../../infra/tenant-context.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';

const EXCLUDED_ASSET_CODES = new Set<string>([
  NOMINAL_CODES.STOCK,
  NOMINAL_CODES.QUARANTINE_STOCK,
  NOMINAL_CODES.WIP_INVENTORY,
  NOMINAL_CODES.ACCUMULATED_DEPRECIATION,
]);

export async function getFixedAssetsOverview(
  db: TallymaticDb,
  organizationId: string,
  actor?: CostActorContext & { isOrgAdmin?: boolean }
) {
  const canReports = hasActorPermission(actor, 'asset_reports', 'view');
  const canRegister = canReports || hasActorPermission(actor, 'asset_register', 'view');
  const canDepRuns = canReports || hasActorPermission(actor, 'depreciation_runs', 'view');
  const canDisposals = canReports || hasActorPermission(actor, 'asset_disposals', 'view');
  const canAddAsset = hasActorPermission(actor, 'asset_register', 'add');
  const canAddDisposal = hasActorPermission(actor, 'asset_disposals', 'add');
  const canBranches = canRegister || canAddAsset || hasActorPermission(actor, 'branches', 'view');
  const canUnits = canRegister || canAddAsset || hasActorPermission(actor, 'divisions', 'view');
  const canProjects = canAddAsset || hasActorPermission(actor, 'project_master', 'view');
  const canAssetAccts = canAddAsset || hasActorPermission(actor, 'coa_nominals', 'view');
  const canBanks = canAddAsset || canAddDisposal || hasActorPermission(actor, 'bank_accounts', 'view');

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [assetRows, runRows, acctRows, unitRows, projRows, branchRows, billRows, hideCost, { baseCurrency, baseDigits }] = await Promise.all([
        tx.select().from(fixedAssets).orderBy(asc(fixedAssets.assetCode)),
        canDepRuns
          ? tx.select().from(depreciationRuns).orderBy(desc(depreciationRuns.periodYm), desc(depreciationRuns.createdAt)).limit(60)
          : Promise.resolve([]),
        canAssetAccts || canBanks ? tx.select().from(accounts).orderBy(asc(accounts.code)) : Promise.resolve([]),
        canUnits ? tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)) : Promise.resolve([]),
        canProjects ? tx.select().from(projects).orderBy(asc(projects.code)) : Promise.resolve([]),
        canBranches ? tx.select().from(branches).orderBy(asc(branches.code)) : Promise.resolve([]),
        canRegister || canDisposals ? tx.select({ id: supplierBills.id, billNumber: supplierBills.billNumber }).from(supplierBills) : Promise.resolve([]),
        actor
          ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
          : Promise.resolve(false),
        resolveOrgBaseCurrencyTx(tx, organizationId),
      ]);
      const m = (v: bigint) => (hideCost ? 0 : minorToNumber(v, baseDigits));
      const assetById = new Map(assetRows.map((a) => [a.id, a]));
      let visibleAssets = assetRows;

      if (!canRegister) {
        visibleAssets = canDisposals ? assetRows.filter((a) => a.status === 'disposed') : [];
      }

      const branchById = new Map(branchRows.map((b) => [b.id, b.name]));
      const billNumById = new Map(billRows.map((b) => [b.id, b.billNumber]));
      const activeAssets = visibleAssets.filter((a) => a.status !== 'disposed');
      const totalCost = activeAssets.reduce((s, a) => s + a.costMinor, 0n);
      const totalAccum = activeAssets.reduce((s, a) => s + a.accumulatedDepMinor, 0n);

      return {
        today: todayIsoDate(),
        hideCostAndMargin: hideCost,
        currentPeriodYm: todayIsoDate().slice(0, 7),
        summary: {
          assetCount: visibleAssets.length,
          activeCount: visibleAssets.filter((a) => a.status === 'active').length,
          totalCost: m(totalCost),
          totalAccumulatedDep: m(totalAccum),
          totalNetBookValue: m(totalCost - totalAccum),
        },
        assets: visibleAssets.map((a) => ({
          id: a.id,
          assetCode: a.assetCode,
          name: a.name,
          category: a.category,
          branchId: a.branchId,
          branchName: a.branchId ? (branchById.get(a.branchId) ?? 'Main') : 'Main',
          sourceBillId: a.sourceBillId,
          sourceBillNumber: a.sourceBillId ? (billNumById.get(a.sourceBillId) ?? null) : null,
          acquisitionDate: a.acquisitionDate,
          method: a.depreciationMethod,
          depreciationStartPolicy: a.depreciationStartPolicy,
          usefulLifeMonths: a.usefulLifeMonths,
          wdvRatePct: a.wdvRateBps / 100,
          cost: m(a.costMinor),
          salvage: m(a.salvageMinor),
          openingAccumulatedDep: m(a.openingAccumulatedDepMinor),
          accumulatedDep: m(a.accumulatedDepMinor),
          netBookValue: m(a.costMinor - a.accumulatedDepMinor),
          lastDepreciationDate: a.lastDepreciationDate,
          disposalDate: a.disposalDate,
          disposalGainLoss: hideCost || a.disposalGainLossMinor === null ? null : minorToNumber(a.disposalGainLossMinor, baseDigits),
          status: a.status,
        })),
        depreciationRuns: runRows.map((r) => ({
          id: r.id,
          assetCode: assetById.get(r.fixedAssetId)?.assetCode ?? 'ASSET',
          assetName: assetById.get(r.fixedAssetId)?.name ?? 'Asset',
          category: assetById.get(r.fixedAssetId)?.category ?? 'Equipment',
          periodYm: r.periodYm,
          runDate: r.runDate,
          method: r.method,
          depreciation: m(r.depreciationMinor),
          nbvAfter: m(r.nbvAfterMinor),
        })),
        branches: canBranches ? branchRows.filter((b) => b.status === 'active').map((b) => ({ id: b.id, code: b.code, name: b.name })) : [],
        assetAccounts: canAssetAccts
          ? acctRows
              .filter((a) => a.category === 'asset' && a.status === 'active' && !a.isControlAccount && !a.isBankOrCash && !EXCLUDED_ASSET_CODES.has(a.code))
              .map((a) => ({ code: a.code, name: a.name }))
          : [],
        bankAccounts: canBanks
          ? acctRows
              .filter((a) => a.isBankOrCash && a.status === 'active' && a.currencyCode.toUpperCase() === baseCurrency)
              .map((a) => ({ code: a.code, name: a.name }))
          : [],
        businessUnits: canUnits ? unitRows.map((u) => ({ id: u.id, code: u.code, name: u.name })) : [],
        projects: canProjects ? projRows.filter((p) => p.status === 'active').map((p) => ({ id: p.id, code: p.code, name: p.name })) : [],
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
