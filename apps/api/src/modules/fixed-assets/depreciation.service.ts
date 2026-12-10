import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  computeMonthlyDepreciation,
  fixedAssetMachine,
  transition,
  type DepreciationMethod,
  type FixedAssetStatus,
} from '@tallymatic/accounting-core';
import { accounts, depreciationRuns, fixedAssets, journalEntries, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import { minorToNumber, type RunDepreciationInput } from '@tallymatic/shared';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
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
  db: TallymaticDb,
  input: RunDepreciationInput & { organizationId: string; actorId?: string }
) {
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

    const [defaults, acctRows, existingRuns] = await Promise.all([
      resolveTenantDefaultsTx(tx, input.organizationId),
      tx.select().from(accounts).where(eq(accounts.organizationId, input.organizationId)),
      tx
        .select({ fixedAssetId: depreciationRuns.fixedAssetId })
        .from(depreciationRuns)
        .where(and(eq(depreciationRuns.organizationId, input.organizationId), eq(depreciationRuns.periodYm, input.periodYm))),
    ]);
    const codeById = new Map(acctRows.map((a) => [a.id, a.code]));
    const alreadyRunIds = new Set(existingRuns.map((r) => r.fixedAssetId));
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
        depreciation: minorToNumber(calc.depreciationMinor),
        nbvAfter: minorToNumber(calc.nbvAfterMinor),
      });
    }

    return { periodYm: input.periodYm, processedCount: posted.length, runs: posted };
  });
}
