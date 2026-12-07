import { desc } from 'drizzle-orm';
import { computeProfitAndLoss, computeTrialBalance, type LedgerAccount } from '@tallymatic/accounting-core';
import {
  accounts,
  auditLogs,
  businessUnits,
  interUnitClearingEntries,
  journalEntries,
  journalLines,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber, type AccountCategory, type AccountingBasis } from '@tallymatic/shared';
import { canActorViewBankDetails, isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';
import { assembleJournalEntries, buildNominalActivityRows } from './accounting-rows.helper.js';
import { buildCashSettlementLinksTx } from './cash-basis-links.js';
import { isCostDerivedClearing, maskJournalEntriesForCost } from './cost-mask.helper.js';

export async function getTrialBalanceFromPg(
  db: TallymaticDb,
  organizationId: string,
  options?: { basis?: AccountingBasis; businessUnitId?: string; fromDate?: string; toDate?: string }
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const acctRows = await tx.select().from(accounts);
      const entryRows = await tx.select().from(journalEntries);
      const lineRows = await tx.select().from(journalLines);
      const cashSettlements =
        options?.basis === 'cash'
          ? await buildCashSettlementLinksTx(tx, { fromDate: options.fromDate, toDate: options.toDate })
          : undefined;

      return computeTrialBalance(
        assembleJournalEntries(entryRows, lineRows, new Map(acctRows.map((a) => [a.id, a.code]))),
        new Map<string, LedgerAccount>(
          acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }])
        ),
        {
          basis: options?.basis,
          businessUnitId: options?.businessUnitId,
          fromDate: options?.fromDate,
          toDate: options?.toDate,
          cashSettlements,
        }
      );
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

export async function getAccountingStatements(
  db: TallymaticDb,
  organizationId: string,
  basis: AccountingBasis = 'accrual',
  businessUnitId?: string,
  dateRange?: { fromDate?: string; toDate?: string },
  actor?: CostActorContext
) {
  return withTenantTx(db, organizationId, async (tx) => {
    const hideCostPolicy = actor
      ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions)
      : false;
    const hideCost = Boolean(actor?.hideCostAndMargin || hideCostPolicy);
    const canViewBanks = canActorViewBankDetails(actor);
    const acctRows = await tx.select().from(accounts);
    const entryRows = await tx.select().from(journalEntries).orderBy(desc(journalEntries.createdAt));
    const lineRows = await tx.select().from(journalLines);
    const unitRows = await tx.select().from(businessUnits);
    const clearingRows = await tx
      .select()
      .from(interUnitClearingEntries)
      .orderBy(desc(interUnitClearingEntries.createdAt));
    const canViewAudit =
      !hideCost &&
      (!actor ||
        actor.actorRole === 'owner' ||
        (actor.permissions !== undefined
          ? Boolean(actor.permissions.audit_log?.includes('view'))
          : actor.actorRole === 'manager'));
    const auditRows = canViewAudit ? await tx.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(40) : [];
    const cashSettlements =
      basis === 'cash' ? await buildCashSettlementLinksTx(tx, dateRange) : undefined;

    const codeById = new Map(acctRows.map((a) => [a.id, a.code]));
    const nameByCode = new Map(acctRows.map((a) => [a.code, a.name]));
    const unitNameById = new Map(unitRows.map((u) => [u.id, u.name]));
    const accountMap = new Map<string, LedgerAccount>(
      acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }])
    );

    const rawEntries = assembleJournalEntries(entryRows, lineRows, codeById);
    const costMasked = hideCost ? maskJournalEntriesForCost(rawEntries) : rawEntries;
    const bankCodes = new Set(acctRows.filter((a) => a.isBankOrCash).map((a) => a.code));
    const visibleEntries = canViewBanks
      ? costMasked
      : costMasked
          .map((e) => ({ ...e, lines: e.lines.filter((l) => !bankCodes.has(l.accountCode)) }))
          .filter((e) => e.lines.length > 0);
    const filterOpts = {
      basis,
      businessUnitId,
      fromDate: dateRange?.fromDate,
      toDate: dateRange?.toDate,
      cashSettlements,
    };
    const tb = hideCost || !canViewBanks
      ? computeTrialBalance(visibleEntries, accountMap, filterOpts)
      : computeTrialBalance(rawEntries, accountMap, filterOpts);
    const pnl = computeProfitAndLoss(rawEntries, accountMap, filterOpts);
    const nominalRows = buildNominalActivityRows({
      entries: visibleEntries,
      basis,
      businessUnitId,
      dateRange,
      settlementIds: new Set((cashSettlements ?? []).map((s) => s.journalEntryId)),
      nameByCode,
      unitNameById,
    });

    return {
      basis,
      businessUnitId: businessUnitId ?? null,
      trialBalance: {
        isBalanced: tb.isBalanced,
        totalGrossDebit: minorToNumber(tb.totalGrossDebitMinor),
        totalGrossCredit: minorToNumber(tb.totalGrossCreditMinor),
        totalClosingDebit: minorToNumber(tb.totalClosingDebitMinor),
        totalClosingCredit: minorToNumber(tb.totalClosingCreditMinor),
        rows: tb.rows.map((row) => ({
          accountCode: row.accountCode,
          accountName: row.accountName,
          category: row.category,
          grossDebit: minorToNumber(row.grossDebitMinor),
          grossCredit: minorToNumber(row.grossCreditMinor),
          netDebit: minorToNumber(row.netDebitMinor),
          netCredit: minorToNumber(row.netCreditMinor),
        })),
      },
      profitAndLoss: {
        revenue: minorToNumber(pnl.revenueMinor),
        costOfSales: hideCost ? 0 : minorToNumber(pnl.costOfSalesMinor),
        grossProfit: hideCost ? 0 : minorToNumber(pnl.grossProfitMinor),
        operatingExpenses: hideCost ? 0 : minorToNumber(pnl.operatingExpensesMinor),
        netProfit: hideCost ? 0 : minorToNumber(pnl.netProfitMinor),
        lines: hideCost
          ? []
          : pnl.lines.map((line) => ({
              accountCode: line.accountCode,
              accountName: line.accountName,
              category: line.category,
              amount: minorToNumber(line.amountMinor),
            })),
      },
      nominalActivityCount: nominalRows.length,
      nominalRows: nominalRows.slice(0, 60),
      coaCount: acctRows.length,
      clearings: clearingRows
        .filter((entry) => !hideCost || !isCostDerivedClearing(entry))
        .map((entry) => ({
        id: entry.id,
        date: entry.entryDate,
        reason: entry.reason,
        fromLabel: entry.fromUnitId ? (unitNameById.get(entry.fromUnitId) ?? 'Division') : 'Shared Shop Till',
        toUnitId: entry.toUnitId,
        toUnitName: entry.toUnitId ? (unitNameById.get(entry.toUnitId) ?? 'Division') : 'Shared Shop Till',
        amount: minorToNumber(entry.amountMinor),
        reference: entry.notes ?? '',
      })),
      auditEvents: auditRows.map((row) => ({
        id: row.id,
        timestamp: row.createdAt.toISOString(),
        actor: row.actorId ?? 'System',
        eventType: row.eventType,
        entity: row.entityType,
        summary: JSON.stringify(row.diffJson ?? {}),
      })),
    };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
