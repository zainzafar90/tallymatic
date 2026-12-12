import { desc, eq } from 'drizzle-orm';
import { computeProfitAndLoss, computeTrialBalance, type LedgerAccount, type ProfitAndLossReport, type TrialBalanceReport } from '@tezaccount/accounting-core';
import {
  accounts, auditLogs, businessUnits, interUnitClearingEntries,
  journalEntries, journalLines, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber, type AccountCategory, type AccountingBasis } from '@tezaccount/shared';
import { canActorViewBankDetails, isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';
import { assembleJournalEntries, buildNominalActivityRows } from './accounting-rows.helper.js';
import { buildCashSettlementLinksTx } from './cash-basis-links.js';
import { isCostDerivedClearing, maskJournalEntriesForCost } from './cost-mask.helper.js';
import { scheduleSnapshotRefresh } from './ledger-month-snapshot-builder.helper.js';
import { deriveProfitAndLossFromTb, queryAccrualTrialBalanceSqlTx, queryNominalActivitySqlTx } from './ledger-sql-aggregate.helper.js';

export async function getTrialBalanceFromPg(
  db: TezAccountDb,
  organizationId: string,
  options?: { basis?: AccountingBasis; businessUnitId?: string; fromDate?: string; toDate?: string }
) {
  const staleMonthsOut = new Set<string>();
  const result = await withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const acctRows = await tx
        .select({ id: accounts.id, code: accounts.code, name: accounts.name, category: accounts.category, isBankOrCash: accounts.isBankOrCash })
        .from(accounts)
        .where(eq(accounts.organizationId, organizationId));

      if ((options?.basis ?? 'accrual') === 'accrual') {
        return queryAccrualTrialBalanceSqlTx(tx, {
          organizationId,
          acctRows,
          fromDate: options?.fromDate,
          toDate: options?.toDate,
          businessUnitId: options?.businessUnitId,
          staleMonthsOut,
        });
      }

      const [entryRows, lineRows, cashSettlements] = await Promise.all([
        tx.select().from(journalEntries).where(eq(journalEntries.organizationId, organizationId)),
        tx.select().from(journalLines).where(eq(journalLines.organizationId, organizationId)).orderBy(journalLines.journalEntryId, journalLines.lineNo),
        buildCashSettlementLinksTx(tx, organizationId, { fromDate: options?.fromDate, toDate: options?.toDate }),
      ]);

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

  scheduleSnapshotRefresh(db, organizationId, [...staleMonthsOut]);

  return result;
}

export async function getAccountingStatements(
  db: TezAccountDb,
  organizationId: string,
  basis: AccountingBasis = 'accrual',
  businessUnitId?: string,
  dateRange?: { fromDate?: string; toDate?: string },
  actor?: CostActorContext,
  nominalPage?: { limit: number; offset: number }
) {
  const nominalLimit = nominalPage?.limit ?? 60;
  const nominalOffset = nominalPage?.offset ?? 0;
  const staleMonthsOut = new Set<string>();
  const result = await withTenantTx(db, organizationId, async (tx) => {
    const hideCostPolicy = actor
      ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions)
      : false;
    const hideCost = Boolean(actor?.hideCostAndMargin || hideCostPolicy);
    const canViewBanks = canActorViewBankDetails(actor);
    const canViewAudit =
      !hideCost &&
      (!actor ||
        actor.actorRole === 'owner' ||
        (actor.permissions !== undefined
          ? Boolean(actor.permissions.audit_log?.includes('view'))
          : actor.actorRole === 'manager'));

    const [acctRows, unitRows, clearingRows, auditRows] = await Promise.all([
      tx
        .select({ id: accounts.id, code: accounts.code, name: accounts.name, category: accounts.category, isBankOrCash: accounts.isBankOrCash })
        .from(accounts)
        .where(eq(accounts.organizationId, organizationId)),
      tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)),
      tx.select().from(interUnitClearingEntries).where(eq(interUnitClearingEntries.organizationId, organizationId)).orderBy(desc(interUnitClearingEntries.createdAt)),
      canViewAudit ? tx.select().from(auditLogs).where(eq(auditLogs.organizationId, organizationId)).orderBy(desc(auditLogs.createdAt)).limit(40) : Promise.resolve([]),
    ]);
    const unitNameById = new Map(unitRows.map((u) => [u.id, u.name]));

    let tb: TrialBalanceReport;
    let pnl: ProfitAndLossReport;
    let nominalActivityCount: number;
    let nominalRows: Array<{
      entryId: string; voucherType: string; voucherNo: string; date: string; reference: string;
      accountCode: string; accountName: string; businessUnitName: string; description: string; debit: number; credit: number;
    }>;

    if (basis === 'accrual' && !hideCost) {
      const [sqlTb, sqlNominal] = await Promise.all([
        queryAccrualTrialBalanceSqlTx(tx, {
          organizationId,
          acctRows,
          businessUnitId,
          fromDate: dateRange?.fromDate,
          toDate: dateRange?.toDate,
          excludeBankAccounts: !canViewBanks,
          staleMonthsOut,
        }),
        queryNominalActivitySqlTx(tx, {
          organizationId,
          businessUnitId,
          fromDate: dateRange?.fromDate,
          toDate: dateRange?.toDate,
          excludeBankAccounts: !canViewBanks,
          unitNameById,
          limit: nominalLimit,
          offset: nominalOffset,
        }),
      ]);

      tb = sqlTb;
      pnl = deriveProfitAndLossFromTb(sqlTb, businessUnitId);
      nominalActivityCount = sqlNominal.totalCount;
      nominalRows = sqlNominal.rows;
    } else {
      const [entryRows, lineRows, cashSettlements] = await Promise.all([
        tx.select().from(journalEntries).where(eq(journalEntries.organizationId, organizationId)).orderBy(desc(journalEntries.createdAt), desc(journalEntries.id)),
        tx.select().from(journalLines).where(eq(journalLines.organizationId, organizationId)).orderBy(journalLines.journalEntryId, journalLines.lineNo),
        basis === 'cash' ? buildCashSettlementLinksTx(tx, organizationId, dateRange) : Promise.resolve(undefined),
      ]);
      const codeById = new Map(acctRows.map((a) => [a.id, a.code]));
      const nameByCode = new Map(acctRows.map((a) => [a.code, a.name]));
      const accountMap = new Map<string, LedgerAccount>(
        acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }])
      );
      const rawEntries = assembleJournalEntries(entryRows, lineRows, codeById);
      const costMasked = hideCost ? maskJournalEntriesForCost(rawEntries) : rawEntries;
      const bankCodes = new Set(acctRows.filter((a) => a.isBankOrCash).map((a) => a.code));
      const visibleEntries = canViewBanks
        ? costMasked
        : costMasked.map((e) => ({ ...e, lines: e.lines.filter((l) => !bankCodes.has(l.accountCode)) })).filter((e) => e.lines.length > 0);
      const filterOpts = { basis, businessUnitId, fromDate: dateRange?.fromDate, toDate: dateRange?.toDate, cashSettlements };

      tb = hideCost || !canViewBanks ? computeTrialBalance(visibleEntries, accountMap, filterOpts) : computeTrialBalance(rawEntries, accountMap, filterOpts);
      pnl = computeProfitAndLoss(rawEntries, accountMap, filterOpts);
      const allNominal = buildNominalActivityRows({
        entries: visibleEntries, nameByCode, unitNameById, ...filterOpts,
      });

      nominalActivityCount = allNominal.length;
      nominalRows = allNominal.slice(nominalOffset, nominalOffset + nominalLimit);
    }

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
          accountCode: row.accountCode, accountName: row.accountName, category: row.category,
          grossDebit: minorToNumber(row.grossDebitMinor), grossCredit: minorToNumber(row.grossCreditMinor),
          netDebit: minorToNumber(row.netDebitMinor), netCredit: minorToNumber(row.netCreditMinor),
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
          : pnl.lines.map((line) => ({ accountCode: line.accountCode, accountName: line.accountName, category: line.category, amount: minorToNumber(line.amountMinor) })),
      },
      nominalActivityCount,
      nominalRows,
      coaCount: acctRows.length,
      clearings: clearingRows
        .filter((entry) => !hideCost || !isCostDerivedClearing(entry))
        .map((entry) => ({
          id: entry.id, date: entry.entryDate, reason: entry.reason,
          fromLabel: entry.fromUnitId ? (unitNameById.get(entry.fromUnitId) ?? 'Division') : 'Shared Shop Till',
          toUnitId: entry.toUnitId, toUnitName: entry.toUnitId ? (unitNameById.get(entry.toUnitId) ?? 'Division') : 'Shared Shop Till',
          amount: minorToNumber(entry.amountMinor), reference: entry.notes ?? '',
        })),
      auditEvents: auditRows.map((row) => ({
        id: row.id, timestamp: row.createdAt.toISOString(), actor: row.actorId ?? 'System',
        eventType: row.eventType, entity: row.entityType, summary: JSON.stringify(row.diffJson ?? {}),
      })),
    };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });

  scheduleSnapshotRefresh(db, organizationId, [...staleMonthsOut]);

  return result;
}
