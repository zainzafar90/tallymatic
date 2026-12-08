import { eq } from 'drizzle-orm';
import { accounts, auditLogs, fixedAssets, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import { minorToNumber, pctToBps, type CreateFixedAssetInput } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { ensureDefaultCoaAccountsTx } from '../ledger/ensure-extended-coa.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';

export { runMonthlyDepreciation } from './depreciation.service.js';

export async function registerFixedAsset(
  db: TallymaticDb,
  input: CreateFixedAssetInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/fixed-assets',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        const costMinor = resolveMoneyMinor(payload.costMinor, payload.costMajor, 'asset cost');
        const salvageMinor =
          payload.salvageMinor !== undefined || payload.salvageMajor !== undefined
            ? resolveMoneyMinor(payload.salvageMinor, payload.salvageMajor, 'salvage value')
            : 0n;

        if (costMinor <= 0n || salvageMinor < 0n || salvageMinor > costMinor) {
          throw new DomainError('Invalid asset cost or salvage value', 400, 'INVALID_ASSET_COST');
        }

        if (payload.depreciationMethod === 'wdv' && (payload.wdvRatePct ?? 0) <= 0) {
          throw new DomainError('WDV depreciation requires wdvRatePct > 0', 400, 'INVALID_WDV_RATE');
        }

        const assetCode = payload.assetAccountCode ?? NOMINAL_CODES.FIXED_ASSETS_EQUIPMENT;
        const depExpCode = payload.depreciationExpenseAccountCode ?? NOMINAL_CODES.DEPRECIATION_EXPENSE;
        const accumCode = payload.accumulatedDepAccountCode ?? NOMINAL_CODES.ACCUMULATED_DEPRECIATION;
        const fundingCode = payload.fundingAccountCode ?? NOMINAL_CODES.CURRENT_BANK;

        await ensureDefaultCoaAccountsTx(tx, organizationId, [assetCode, depExpCode, accumCode, fundingCode]);
        const [defaults, acctRows] = await Promise.all([
          resolveTenantDefaultsTx(tx, organizationId),
          tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)),
        ]);
        const byCode = new Map(acctRows.map((a) => [a.code, a]));
        const assetAcct = byCode.get(assetCode);
        const depExpAcct = byCode.get(depExpCode);
        const accumAcct = byCode.get(accumCode);
        const fundingAcct = byCode.get(fundingCode);

        if (
          !assetAcct || !depExpAcct || !accumAcct || !fundingAcct ||
          [assetAcct, depExpAcct, accumAcct, fundingAcct].some((a) => a.status !== 'active' || a.isControlAccount)
        ) {
          throw new DomainError('Fixed asset accounts must be active non-control nominals', 400, 'INVALID_ASSET_ACCOUNTS');
        }

        let acquisitionJournalEntryId: string | null = null;

        if (payload.capitalizeInLedger) {
          const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'JN');
          const journal = await postJournalInTx(tx, {
            organizationId,
            branchId: defaults.branchId,
            actorId,
            voucherType: 'JN',
            voucherNo,
            entryDate: payload.acquisitionDate,
            reference: payload.assetCode,
            memo: `Capitalize fixed asset ${payload.assetCode} — ${payload.name}`,
            sourceEntityType: 'fixed_asset',
            lines: [
              { accountCode: assetAcct.code, description: `${payload.assetCode} acquisition`, debitBaseMinor: costMinor, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, projectId: payload.projectId },
              { accountCode: fundingAcct.code, description: `${payload.assetCode} funding`, debitBaseMinor: 0n, creditBaseMinor: costMinor, businessUnitId: payload.businessUnitId, projectId: payload.projectId, cashSettledAt: fundingAcct.isBankOrCash ? `${payload.acquisitionDate}T00:00:00.000Z` : undefined },
            ],
          });

          acquisitionJournalEntryId = journal.id;
        }

        const [asset] = await tx
          .insert(fixedAssets)
          .values({
            organizationId,
            assetCode: payload.assetCode.toUpperCase(),
            name: payload.name,
            acquisitionDate: payload.acquisitionDate,
            costMinor,
            salvageMinor,
            usefulLifeMonths: payload.usefulLifeMonths,
            depreciationMethod: payload.depreciationMethod,
            wdvRateBps: pctToBps(payload.wdvRatePct ?? 0),
            accumulatedDepMinor: 0n,
            assetAccountId: assetAcct.id,
            depreciationExpenseAccountId: depExpAcct.id,
            accumulatedDepAccountId: accumAcct.id,
            businessUnitId: payload.businessUnitId ?? null,
            projectId: payload.projectId ?? null,
            acquisitionJournalEntryId,
            status: 'active',
          })
          .returning();

        if (!asset) {
          throw new DomainError('Failed to register fixed asset', 500, 'ASSET_CREATE_FAILED');
        }

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'create',
          entityType: 'fixed_asset',
          entityId: asset.id,
          diffJson: { assetCode: asset.assetCode, costMinor: costMinor.toString(), method: asset.depreciationMethod },
        });

        return { id: asset.id, assetCode: asset.assetCode, name: asset.name, cost: minorToNumber(costMinor) };
      },
    });

    return { asset: result, replayed };
  });
}
