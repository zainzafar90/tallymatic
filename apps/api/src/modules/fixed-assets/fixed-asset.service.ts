import { eq } from 'drizzle-orm';
import type { JournalLineInput } from '@tezaccount/accounting-core';
import { accounts, auditLogs, fixedAssets, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { minorToNumber, pctToBps, type CreateFixedAssetInput } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { ensureDefaultCoaAccountsTx } from '../ledger/ensure-extended-coa.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { assertDateNotLockedTx } from '../ledger/lock-date.helper.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';

export { runMonthlyDepreciation } from './depreciation.service.js';

export async function registerFixedAsset(
  db: TezAccountDb,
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
        const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, organizationId);
        const costMinor = resolveMoneyMinor(payload.costMinor, payload.costMajor, 'asset cost', baseDigits);
        const salvageMinor =
          payload.salvageMinor !== undefined || payload.salvageMajor !== undefined
            ? resolveMoneyMinor(payload.salvageMinor, payload.salvageMajor, 'salvage value', baseDigits)
            : 0n;
        const openingAccumMinor =
          payload.openingAccumulatedDepMinor !== undefined || payload.openingAccumulatedDepMajor !== undefined
            ? resolveMoneyMinor(payload.openingAccumulatedDepMinor, payload.openingAccumulatedDepMajor, 'opening accumulated depreciation', baseDigits)
            : 0n;

        if (costMinor <= 0n || salvageMinor < 0n || salvageMinor > costMinor) {
          throw new DomainError('Invalid asset cost or salvage value', 400, 'INVALID_ASSET_COST');
        }

        if (openingAccumMinor < 0n || openingAccumMinor > costMinor - salvageMinor) {
          throw new DomainError('Opening accumulated depreciation cannot exceed depreciable cost', 400, 'INVALID_OPENING_DEP');
        }

        if (payload.depreciationMethod === 'wdv' && (payload.wdvRatePct ?? 0) <= 0) {
          throw new DomainError('WDV depreciation requires wdvRatePct > 0', 400, 'INVALID_WDV_RATE');
        }

        const assetCode = payload.assetAccountCode ?? NOMINAL_CODES.FIXED_ASSETS_EQUIPMENT;
        const depExpCode = payload.depreciationExpenseAccountCode ?? NOMINAL_CODES.DEPRECIATION_EXPENSE;
        const accumCode = payload.accumulatedDepAccountCode ?? NOMINAL_CODES.ACCUMULATED_DEPRECIATION;
        const defaultFunding = openingAccumMinor > 0n ? NOMINAL_CODES.GENERAL_RESERVES : NOMINAL_CODES.CURRENT_BANK;
        const fundingCode = payload.fundingAccountCode ?? defaultFunding;

        await ensureDefaultCoaAccountsTx(tx, organizationId, [assetCode, depExpCode, accumCode, fundingCode]);
        const [defaults, acctRows] = await Promise.all([
          resolveTenantDefaultsTx(tx, organizationId),
          tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)),
        ]);
        const branchId = payload.branchId ?? defaults.branchId;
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
          const voucherNo = await nextDocumentNumberTx(tx, organizationId, branchId, 'JN');
          const nbvMinor = costMinor - openingAccumMinor;
          const lines: JournalLineInput[] = [
            { accountCode: assetAcct.code, description: `${payload.assetCode} acquisition`, debitBaseMinor: costMinor, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, projectId: payload.projectId },
          ];

          if (openingAccumMinor > 0n) {
            lines.push({ accountCode: accumAcct.code, description: `${payload.assetCode} opening accumulated dep`, debitBaseMinor: 0n, creditBaseMinor: openingAccumMinor, businessUnitId: payload.businessUnitId, projectId: payload.projectId });
          }

          if (nbvMinor > 0n) {
            lines.push({
              accountCode: fundingAcct.code,
              description: `${payload.assetCode} funding`,
              debitBaseMinor: 0n,
              creditBaseMinor: nbvMinor,
              businessUnitId: payload.businessUnitId,
              projectId: payload.projectId,
              cashSettledAt: fundingAcct.isBankOrCash ? `${payload.acquisitionDate}T00:00:00.000Z` : undefined,
            });
          }

          const journal = await postJournalInTx(tx, {
            organizationId, branchId, actorId, voucherType: 'JN', voucherNo,
            entryDate: payload.acquisitionDate, reference: payload.assetCode,
            memo: `Capitalize fixed asset ${payload.assetCode} — ${payload.name}`,
            sourceEntityType: 'fixed_asset', lines,
          });

          acquisitionJournalEntryId = journal.id;
        } else {
          await assertDateNotLockedTx(tx, organizationId, actorId, payload.acquisitionDate);
        }

        const initialStatus = openingAccumMinor >= costMinor - salvageMinor ? 'fully_depreciated' : 'active';
        const [asset] = await tx
          .insert(fixedAssets)
          .values({
            organizationId,
            assetCode: payload.assetCode.toUpperCase(),
            name: payload.name,
            category: payload.category ?? 'Equipment',
            branchId,
            acquisitionDate: payload.acquisitionDate,
            costMinor,
            salvageMinor,
            usefulLifeMonths: payload.usefulLifeMonths,
            depreciationMethod: payload.depreciationMethod,
            depreciationStartPolicy: payload.depreciationStartPolicy ?? 'full_month',
            wdvRateBps: pctToBps(payload.wdvRatePct ?? 0),
            openingAccumulatedDepMinor: openingAccumMinor,
            accumulatedDepMinor: openingAccumMinor,
            assetAccountId: assetAcct.id,
            depreciationExpenseAccountId: depExpAcct.id,
            accumulatedDepAccountId: accumAcct.id,
            businessUnitId: payload.businessUnitId ?? null,
            projectId: payload.projectId ?? null,
            acquisitionJournalEntryId,
            status: initialStatus,
          })
          .returning();

        if (!asset) {
          throw new DomainError('Failed to register fixed asset', 500, 'ASSET_CREATE_FAILED');
        }

        await tx.insert(auditLogs).values({
          organizationId, actorId, eventType: 'create', entityType: 'fixed_asset', entityId: asset.id,
          diffJson: { assetCode: asset.assetCode, category: asset.category, costMinor: costMinor.toString(), openingAccumMinor: openingAccumMinor.toString(), method: asset.depreciationMethod },
        });

        return {
          id: asset.id,
          assetCode: asset.assetCode,
          name: asset.name,
          category: asset.category,
          cost: minorToNumber(costMinor, baseDigits),
          openingAccumulatedDep: minorToNumber(openingAccumMinor, baseDigits),
          netBookValue: minorToNumber(costMinor - openingAccumMinor, baseDigits),
        };
      },
    });

    return { asset: result, replayed };
  });
}
