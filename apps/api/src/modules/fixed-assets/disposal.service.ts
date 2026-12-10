import { and, eq } from 'drizzle-orm';
import {
  computeAssetDisposal,
  fixedAssetMachine,
  transition,
  type FixedAssetStatus,
  type JournalLineInput,
} from '@tezaccount/accounting-core';
import { accounts, auditLogs, fixedAssets, journalEntries, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { minorToNumber, type DisposeFixedAssetInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { ensureDefaultCoaAccountsTx } from '../ledger/ensure-extended-coa.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';

export async function disposeFixedAsset(
  db: TezAccountDb,
  input: DisposeFixedAssetInput & { organizationId: string; fixedAssetId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [asset] = await tx
      .select()
      .from(fixedAssets)
      .where(and(eq(fixedAssets.id, input.fixedAssetId), eq(fixedAssets.organizationId, input.organizationId)))
      .for('update');

    if (!asset) {
      throw new NotFoundError('Fixed asset not found');
    }

    if (input.disposalDate < asset.acquisitionDate) {
      throw new DomainError('Disposal date cannot precede acquisition date', 400, 'INVALID_DISPOSAL_DATE');
    }

    if (asset.lastDepreciationDate && input.disposalDate < asset.lastDepreciationDate) {
      throw new DomainError('Disposal date cannot precede last depreciation date', 400, 'INVALID_DISPOSAL_DATE');
    }

    const nextStatus = transition(fixedAssetMachine, asset.status as FixedAssetStatus, 'DISPOSE', {}).to;
    const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, input.organizationId);
    const proceedsMinor =
      input.proceedsMinor !== undefined || input.proceedsMajor !== undefined
        ? resolveMoneyMinor(input.proceedsMinor, input.proceedsMajor, 'disposal proceeds', baseDigits)
        : 0n;
    const calc = computeAssetDisposal({
      costMinor: asset.costMinor,
      accumulatedDepMinor: asset.accumulatedDepMinor,
      proceedsMinor,
    });
    const proceedsCode = input.proceedsAccountCode ?? NOMINAL_CODES.CURRENT_BANK;

    await ensureDefaultCoaAccountsTx(tx, input.organizationId, [
      proceedsCode,
      NOMINAL_CODES.ASSET_DISPOSAL_GAIN,
      NOMINAL_CODES.ASSET_DISPOSAL_LOSS,
    ]);
    const [defaults, acctRows] = await Promise.all([
      resolveTenantDefaultsTx(tx, input.organizationId),
      tx.select().from(accounts).where(eq(accounts.organizationId, input.organizationId)),
    ]);
    const byId = new Map(acctRows.map((a) => [a.id, a]));
    const byCode = new Map(acctRows.map((a) => [a.code, a]));
    const assetAcct = asset.assetAccountId ? byId.get(asset.assetAccountId) : byCode.get(NOMINAL_CODES.FIXED_ASSETS_EQUIPMENT);
    const accumAcct = asset.accumulatedDepAccountId ? byId.get(asset.accumulatedDepAccountId) : byCode.get(NOMINAL_CODES.ACCUMULATED_DEPRECIATION);
    const proceedsAcct = byCode.get(proceedsCode);

    if (
      !assetAcct || !accumAcct || !proceedsAcct ||
      [assetAcct, accumAcct, proceedsAcct].some((a) => a.status !== 'active' || a.isControlAccount)
    ) {
      throw new DomainError('Disposal accounts must be active non-control nominals', 400, 'INVALID_DISPOSAL_ACCOUNTS');
    }

    const unitId = asset.businessUnitId ?? undefined;
    const projectId = asset.projectId ?? undefined;
    const lines: JournalLineInput[] = [];

    if (proceedsMinor > 0n) {
      lines.push({
        accountCode: proceedsAcct.code,
        description: `${asset.assetCode} disposal proceeds`,
        debitBaseMinor: proceedsMinor,
        creditBaseMinor: 0n,
        businessUnitId: unitId,
        projectId,
        cashSettledAt: proceedsAcct.isBankOrCash ? `${input.disposalDate}T00:00:00.000Z` : undefined,
      });
    }

    if (asset.accumulatedDepMinor > 0n) {
      lines.push({
        accountCode: accumAcct.code,
        description: `${asset.assetCode} clear accumulated depreciation`,
        debitBaseMinor: asset.accumulatedDepMinor,
        creditBaseMinor: 0n,
        businessUnitId: unitId,
        projectId,
      });
    }

    if (calc.lossMinor > 0n) {
      lines.push({
        accountCode: NOMINAL_CODES.ASSET_DISPOSAL_LOSS,
        description: `${asset.assetCode} disposal loss`,
        debitBaseMinor: calc.lossMinor,
        creditBaseMinor: 0n,
        businessUnitId: unitId,
        projectId,
      });
    }

    lines.push({
      accountCode: assetAcct.code,
      description: `${asset.assetCode} derecognize asset cost`,
      debitBaseMinor: 0n,
      creditBaseMinor: asset.costMinor,
      businessUnitId: unitId,
      projectId,
    });

    if (calc.gainMinor > 0n) {
      lines.push({
        accountCode: NOMINAL_CODES.ASSET_DISPOSAL_GAIN,
        description: `${asset.assetCode} disposal gain`,
        debitBaseMinor: 0n,
        creditBaseMinor: calc.gainMinor,
        businessUnitId: unitId,
        projectId,
      });
    }

    let acqBranchId: string | null = null;

    if (asset.acquisitionJournalEntryId) {
      const [acqJe] = await tx
        .select({ branchId: journalEntries.branchId })
        .from(journalEntries)
        .where(and(eq(journalEntries.id, asset.acquisitionJournalEntryId), eq(journalEntries.organizationId, input.organizationId)))
        .limit(1);

      acqBranchId = acqJe?.branchId ?? null;
    }

    const disposalBranchId = acqBranchId ?? asset.branchId ?? defaults.branchId;
    const voucherNo = await nextDocumentNumberTx(tx, input.organizationId, disposalBranchId, 'DEP', input.disposalDate);
    const journal = await postJournalInTx(tx, {
      organizationId: input.organizationId,
      branchId: disposalBranchId,
      actorId: input.actorId,
      voucherType: 'DEP',
      voucherNo,
      entryDate: input.disposalDate,
      reference: asset.assetCode,
      memo: input.notes ?? `Dispose fixed asset ${asset.assetCode}`,
      lines,
    });

    await tx
      .update(fixedAssets)
      .set({
        status: nextStatus,
        disposalDate: input.disposalDate,
        disposalProceedsMinor: proceedsMinor,
        disposalGainLossMinor: calc.signedGainLossMinor,
        disposalJournalEntryId: journal.id,
      })
      .where(eq(fixedAssets.id, asset.id));

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'dispose',
      entityType: 'fixed_asset',
      entityId: asset.id,
      diffJson: { assetCode: asset.assetCode, proceeds: minorToNumber(proceedsMinor, baseDigits), gainLoss: minorToNumber(calc.signedGainLossMinor, baseDigits) },
    });

    return {
      asset: {
        id: asset.id,
        assetCode: asset.assetCode,
        status: nextStatus,
        netBookValue: minorToNumber(calc.netBookValueMinor, baseDigits),
        gainLoss: minorToNumber(calc.signedGainLossMinor, baseDigits),
        voucherNo,
      },
    };
  });
}
