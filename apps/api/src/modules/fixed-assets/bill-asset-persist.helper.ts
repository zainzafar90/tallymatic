import { eq } from 'drizzle-orm';
import { accounts, auditLogs, fixedAssets, type TezAccountTx } from '@tezaccount/db';
import { pctToBps, toMinor, type CreateSupplierBillInput } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { ensureDefaultCoaAccountsTx } from '../ledger/ensure-extended-coa.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

type ExpenseLine = NonNullable<CreateSupplierBillInput['expenseLines']>[number];

export interface PendingBillFixedAsset {
  assetAccountCode: string;
  description: string;
  businessUnitId: string;
  costBaseMinor: bigint;
  assetMeta: NonNullable<ExpenseLine['assetMeta']>;
}

export async function persistBillFixedAssetsTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    branchId: string;
    billId: string;
    billDate: string;
    journalEntryId: string;
    actorId?: string;
    pendingAssets: PendingBillFixedAsset[];
  }
): Promise<number> {
  if (params.pendingAssets.length === 0) {
    return 0;
  }

  const neededCodes = new Set<string>();

  for (const item of params.pendingAssets) {
    neededCodes.add(item.assetAccountCode);
    neededCodes.add(item.assetMeta.depreciationExpenseAccountCode ?? NOMINAL_CODES.DEPRECIATION_EXPENSE);
    neededCodes.add(item.assetMeta.accumulatedDepAccountCode ?? NOMINAL_CODES.ACCUMULATED_DEPRECIATION);
  }

  await ensureDefaultCoaAccountsTx(tx, params.organizationId, [...neededCodes]);
  const [{ baseDigits }, acctRows] = await Promise.all([
    resolveOrgBaseCurrencyTx(tx, params.organizationId),
    tx.select().from(accounts).where(eq(accounts.organizationId, params.organizationId)),
  ]);
  const byCode = new Map(acctRows.map((a) => [a.code, a]));

  for (const item of params.pendingAssets) {
    const meta = item.assetMeta;
    const salvageMinor = meta.salvageMajor !== undefined ? toMinor(meta.salvageMajor, baseDigits) : 0n;

    if (salvageMinor < 0n || salvageMinor > item.costBaseMinor) {
      throw new DomainError(`Invalid salvage value for asset ${meta.assetCode}`, 400, 'INVALID_ASSET_COST');
    }

    if (meta.depreciationMethod === 'wdv' && (meta.wdvRatePct ?? 0) <= 0) {
      throw new DomainError(`WDV depreciation requires wdvRatePct > 0 for ${meta.assetCode}`, 400, 'INVALID_WDV_RATE');
    }

    const assetAcct = byCode.get(item.assetAccountCode);
    const depExpAcct = byCode.get(meta.depreciationExpenseAccountCode ?? NOMINAL_CODES.DEPRECIATION_EXPENSE);
    const accumAcct = byCode.get(meta.accumulatedDepAccountCode ?? NOMINAL_CODES.ACCUMULATED_DEPRECIATION);

    if (
      !assetAcct || !depExpAcct || !accumAcct ||
      [assetAcct, depExpAcct, accumAcct].some((a) => a.status !== 'active' || a.isControlAccount)
    ) {
      throw new DomainError(`Invalid fixed asset accounts for ${meta.assetCode}`, 400, 'INVALID_ASSET_ACCOUNTS');
    }

    const [created] = await tx
      .insert(fixedAssets)
      .values({
        organizationId: params.organizationId,
        assetCode: meta.assetCode.toUpperCase(),
        name: meta.name ?? item.description,
        category: meta.category,
        branchId: params.branchId,
        sourceBillId: params.billId,
        acquisitionDate: params.billDate,
        costMinor: item.costBaseMinor,
        salvageMinor,
        usefulLifeMonths: meta.usefulLifeMonths,
        depreciationMethod: meta.depreciationMethod,
        depreciationStartPolicy: meta.depreciationStartPolicy,
        wdvRateBps: pctToBps(meta.wdvRatePct ?? 0),
        openingAccumulatedDepMinor: 0n,
        accumulatedDepMinor: 0n,
        assetAccountId: assetAcct.id,
        depreciationExpenseAccountId: depExpAcct.id,
        accumulatedDepAccountId: accumAcct.id,
        businessUnitId: item.businessUnitId,
        acquisitionJournalEntryId: params.journalEntryId,
        status: 'active',
      })
      .returning();

    if (!created) {
      throw new DomainError(`Failed to register fixed asset ${meta.assetCode}`, 500, 'ASSET_CREATE_FAILED');
    }

    await tx.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorId: params.actorId,
      eventType: 'create',
      entityType: 'fixed_asset',
      entityId: created.id,
      diffJson: { assetCode: created.assetCode, sourceBillId: params.billId, costMinor: item.costBaseMinor.toString() },
    });
  }

  return params.pendingAssets.length;
}
