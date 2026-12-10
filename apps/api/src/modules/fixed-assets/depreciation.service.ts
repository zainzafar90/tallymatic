import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  computeMonthlyDepreciation,
  fixedAssetMachine,
  transition,
  type DepreciationMethod,
  type FixedAssetStatus,
} from '@tezaccount/accounting-core';
import { accounts, depreciationRuns, fixedAssets, journalEntries, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { minorToNumber, type RunDepreciationInput } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

function computeProRataDays(acquisitionDate: string, periodYm: string): { activeDays: number; daysInMonth: number } | undefined {
  if (acquisitionDate.slice(0, 7) !== periodYm) {
    return undefined;
  }

  const [yrStr, moStr, dayStr] = acquisitionDate.split('-');
  const yr = Number(yrStr);
  const mo = Number(moStr);
  const day = Number(dayStr);
  const daysInMonth = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
  const activeDays = Math.max(1, daysInMonth - day + 1);

  return { activeDays, daysInMonth };
}

export async function runMonthlyDepreciation(
  db: TezAccountDb,
  input: RunDepreciationInput & { organizationId: string; actorId?: string }
) {
  if (input.periodYm > input.runDate.slice(0, 7)) {
    throw new DomainError(
      `Depreciation period ${input.periodYm} cannot be later than run date month ${input.runDate.slice(0, 7)}`,
      400,
      'FUTURE_DEPRECIATION_PERIOD'
    );
  }

  return withTenantTx(db, input.organizationId, async (tx) => {
    /* Acquire deterministic FOR UPDATE locks before reading depreciation_runs */
    const targetAssets = input.fixedAssetId
      ? await tx
          .select()
          .from(fixedAssets)
          .where(and(eq(fixedAssets.id, input.fixedAssetId), eq(fixedAssets.organizationId, input.organizationId)))
          .orderBy(asc(fixedAssets.id))
          .for('update')
      : await tx
          .select()
          .from(fixedAssets)
          .where(and(eq(fixedAssets.organizationId, input.organizationId), eq(fixedAssets.status, 'active')))
          .orderBy(asc(fixedAssets.id))
          .for('update');

    const targetIds = targetAssets.map((a) => a.id);
    const [defaults, { baseDigits }, acctRows, priorRuns] = await Promise.all([
      resolveTenantDefaultsTx(tx, input.organizationId),
      resolveOrgBaseCurrencyTx(tx, input.organizationId),
      tx.select().from(accounts).where(eq(accounts.organizationId, input.organizationId)),
      targetIds.length > 0
        ? tx
            .select({ fixedAssetId: depreciationRuns.fixedAssetId, periodYm: depreciationRuns.periodYm })
            .from(depreciationRuns)
            .where(and(eq(depreciationRuns.organizationId, input.organizationId), inArray(depreciationRuns.fixedAssetId, targetIds)))
        : Promise.resolve([]),
    ]);
    const codeById = new Map(acctRows.map((a) => [a.id, a.code]));
    const alreadyRunIds = new Set<string>();
    const latestPeriodByAsset = new Map<string, string>();

    for (const run of priorRuns) {
      if (run.periodYm === input.periodYm) {
        alreadyRunIds.add(run.fixedAssetId);
      }

      const prevLatest = latestPeriodByAsset.get(run.fixedAssetId);

      if (!prevLatest || run.periodYm > prevLatest) {
        latestPeriodByAsset.set(run.fixedAssetId, run.periodYm);
      }
    }

    const acqJeIds = [...new Set(targetAssets.map((a) => a.acquisitionJournalEntryId).filter((id): id is string => Boolean(id)))];
    const acqBranchRows = acqJeIds.length > 0
      ? await tx.select({ id: journalEntries.id, branchId: journalEntries.branchId }).from(journalEntries)
          .where(and(eq(journalEntries.organizationId, input.organizationId), inArray(journalEntries.id, acqJeIds)))
      : [];
    const acqBranchByJeId = new Map(acqBranchRows.map((r) => [r.id, r.branchId]));
    const posted: Array<{ assetCode: string; voucherNo: string; depreciation: number; nbvAfter: number }> = [];

    for (const asset of targetAssets) {
      if (
        asset.status !== 'active' ||
        alreadyRunIds.has(asset.id) ||
        asset.acquisitionDate.slice(0, 7) > input.periodYm ||
        asset.acquisitionDate > input.runDate
      ) {
        continue;
      }

      const latestPeriod = latestPeriodByAsset.get(asset.id);

      if (latestPeriod && latestPeriod > input.periodYm) {
        throw new DomainError(
          `Cannot post depreciation for ${input.periodYm} before already-posted period ${latestPeriod} on ${asset.assetCode}`,
          409,
          'DEPRECIATION_OUT_OF_ORDER'
        );
      }

      if (asset.lastDepreciationDate && input.runDate < asset.lastDepreciationDate) {
        throw new DomainError(
          `Depreciation run date ${input.runDate} cannot precede last run date ${asset.lastDepreciationDate} on ${asset.assetCode}`,
          409,
          'DEPRECIATION_OUT_OF_ORDER'
        );
      }

      const proRataDays = asset.depreciationStartPolicy === 'pro_rata'
        ? computeProRataDays(asset.acquisitionDate, input.periodYm)
        : undefined;
      const calc = computeMonthlyDepreciation({
        costMinor: asset.costMinor,
        salvageMinor: asset.salvageMinor,
        usefulLifeMonths: asset.usefulLifeMonths,
        method: asset.depreciationMethod as DepreciationMethod,
        wdvRateBps: asset.wdvRateBps,
        accumulatedDepMinor: asset.accumulatedDepMinor,
        proRataDays,
      });

      if (calc.depreciationMinor <= 0n) {
        continue;
      }

      const depExpCode = (asset.depreciationExpenseAccountId && codeById.get(asset.depreciationExpenseAccountId)) || NOMINAL_CODES.DEPRECIATION_EXPENSE;
      const accumCode = (asset.accumulatedDepAccountId && codeById.get(asset.accumulatedDepAccountId)) || NOMINAL_CODES.ACCUMULATED_DEPRECIATION;
      const acqBranchId = asset.acquisitionJournalEntryId ? (acqBranchByJeId.get(asset.acquisitionJournalEntryId) ?? null) : null;
      const assetBranchId = acqBranchId ?? asset.branchId ?? defaults.branchId;
      const voucherNo = await nextDocumentNumberTx(tx, input.organizationId, assetBranchId, 'DEP', input.runDate);
      const journal = await postJournalInTx(tx, {
        organizationId: input.organizationId,
        branchId: assetBranchId,
        actorId: input.actorId,
        voucherType: 'DEP',
        voucherNo,
        entryDate: input.runDate,
        reference: `${asset.assetCode}:${input.periodYm}`,
        memo: `Depreciation ${input.periodYm} — ${asset.assetCode} (${asset.depreciationMethod.toUpperCase()})`,
        lines: [
          { accountCode: depExpCode, description: `${voucherNo} ${asset.name}`, debitBaseMinor: calc.depreciationMinor, creditBaseMinor: 0n, businessUnitId: asset.businessUnitId ?? undefined, projectId: asset.projectId ?? undefined },
          { accountCode: accumCode, description: `${voucherNo} accum dep`, debitBaseMinor: 0n, creditBaseMinor: calc.depreciationMinor, businessUnitId: asset.businessUnitId ?? undefined, projectId: asset.projectId ?? undefined },
        ],
      });

      const nextStatus = transition(
        fixedAssetMachine,
        asset.status as FixedAssetStatus,
        calc.becomesFullyDepreciated ? 'FINISH_DEPRECIATION' : 'DEPRECIATE',
        { remainingDepreciableMinor: asset.costMinor - asset.salvageMinor - asset.accumulatedDepMinor }
      ).to;

      await tx.insert(depreciationRuns).values({
        organizationId: input.organizationId,
        fixedAssetId: asset.id,
        periodYm: input.periodYm,
        runDate: input.runDate,
        method: asset.depreciationMethod,
        depreciationMinor: calc.depreciationMinor,
        nbvAfterMinor: calc.nbvAfterMinor,
        journalEntryId: journal.id,
        createdBy: input.actorId,
      });

      await tx
        .update(fixedAssets)
        .set({ accumulatedDepMinor: calc.accumulatedAfterMinor, lastDepreciationDate: input.runDate, status: nextStatus })
        .where(eq(fixedAssets.id, asset.id));

      posted.push({
        assetCode: asset.assetCode,
        voucherNo,
        depreciation: minorToNumber(calc.depreciationMinor, baseDigits),
        nbvAfter: minorToNumber(calc.nbvAfterMinor, baseDigits),
      });
    }

    return { periodYm: input.periodYm, processedCount: posted.length, runs: posted };
  });
}
