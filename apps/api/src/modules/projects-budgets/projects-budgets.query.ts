import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { asc } from 'drizzle-orm';
import {
  computeBudgetVariance,
  computeProfitAndLoss,
  type LedgerAccount,
} from '@tezaccount/accounting-core';
import {
  accounts,
  budgets,
  businessUnits,
  journalEntries,
  journalLines,
  projects,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import {
  minorStringToBigInt,
  minorToNumber,
  type AccountCategory,
} from '@tezaccount/shared';
import { currentFiscalYear, todayIsoDate } from '../../infra/tenant-context.js';
import { assembleJournalEntries } from '../ledger/accounting-rows.helper.js';
import { isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';

export async function getProjectsBudgetsOverview(
  db: TezAccountDb,
  organizationId: string,
  actor?: CostActorContext
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, organizationId);
      const [projRows, budgetRows, acctRows, unitRows, entryRows, lineRows, hideCost] = await Promise.all([
        tx.select().from(projects).orderBy(asc(projects.code)),
        tx.select().from(budgets).orderBy(asc(budgets.fiscalYear), asc(budgets.name)),
        tx.select().from(accounts).orderBy(asc(accounts.code)),
        tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)),
        tx.select().from(journalEntries),
        tx.select().from(journalLines),
        actor
          ? isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
          : Promise.resolve(false),
      ]);

      const codeById = new Map(acctRows.map((a) => [a.id, a.code]));
      const acctMap = new Map<string, LedgerAccount>(
        acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }])
      );
      const entries = assembleJournalEntries(entryRows, lineRows, codeById);

      const projectSummaries = projRows.map((p) => {
        const pnl = computeProfitAndLoss(entries, acctMap, {
          basis: 'accrual',
          projectId: p.id,
          fromDate: p.startDate ?? undefined,
          toDate: p.endDate ?? undefined,
        });
        const totalCostMinor = pnl.costOfSalesMinor + pnl.operatingExpensesMinor;
        const budgetUsedPct =
          p.budgetMinor > 0n
            ? Number(((Number(totalCostMinor) / Number(p.budgetMinor)) * 100).toFixed(2))
            : 0;

        return {
          id: p.id,
          code: p.code,
          name: p.name,
          status: p.status,
          startDate: p.startDate,
          endDate: p.endDate,
          budget: minorToNumber(p.budgetMinor, baseDigits),
          revenue: minorToNumber(pnl.revenueMinor, baseDigits),
          costOfSales: hideCost ? 0 : minorToNumber(pnl.costOfSalesMinor, baseDigits),
          operatingExpenses: hideCost ? 0 : minorToNumber(pnl.operatingExpensesMinor, baseDigits),
          netProfit: hideCost ? 0 : minorToNumber(pnl.netProfitMinor, baseDigits),
          budgetUsedPct: hideCost ? 0 : budgetUsedPct,
        };
      });

      const budgetReports = budgetRows.map((b) => {
        const pnl = computeProfitAndLoss(entries, acctMap, {
          basis: 'accrual',
          fromDate: b.startDate,
          toDate: b.endDate,
          projectId: b.projectId ?? undefined,
          businessUnitId: b.businessUnitId ?? undefined,
        });
        const actualByCode = new Map(pnl.lines.map((l) => [l.accountCode, l.amountMinor]));
        const variance = computeBudgetVariance(
          b.linesJson.map((line) => {
            const acct = acctMap.get(line.accountCode);

            return {
              accountCode: line.accountCode,
              accountName: acct?.name ?? line.accountCode,
              category: acct?.category ?? 'expense',
              budgetMinor: minorStringToBigInt(line.annualBudgetMinor),
              actualMinor: actualByCode.get(line.accountCode) ?? 0n,
            };
          })
        );

        return {
          id: b.id,
          name: b.name,
          fiscalYear: b.fiscalYear,
          startDate: b.startDate,
          endDate: b.endDate,
          projectId: b.projectId,
          businessUnitId: b.businessUnitId,
          totalBudgetIncome: minorToNumber(variance.totalBudgetIncomeMinor, baseDigits),
          totalActualIncome: minorToNumber(variance.totalActualIncomeMinor, baseDigits),
          totalBudgetExpense: minorToNumber(variance.totalBudgetExpenseMinor, baseDigits),
          totalActualExpense: hideCost ? 0 : minorToNumber(variance.totalActualExpenseMinor, baseDigits),
          netBudgetProfit: minorToNumber(variance.netBudgetProfitMinor, baseDigits),
          netActualProfit: hideCost ? 0 : minorToNumber(variance.netActualProfitMinor, baseDigits),
          rows: variance.rows.map((r) => {
            const maskRow = hideCost && r.category !== 'income';

            return {
              accountCode: r.accountCode,
              accountName: r.accountName,
              category: r.category,
              budget: minorToNumber(r.budgetMinor, baseDigits),
              actual: maskRow ? 0 : minorToNumber(r.actualMinor, baseDigits),
              variance: maskRow ? 0 : minorToNumber(r.varianceMinor, baseDigits),
              utilizationPct: maskRow ? 0 : r.utilizationPct,
              favorable: maskRow ? true : r.favorable,
            };
          }),
        };
      });

      return {
        today: todayIsoDate(),
        hideCostAndMargin: hideCost,
        currentFiscalYear: currentFiscalYear(),
        projects: projectSummaries,
        budgets: budgetReports,
        pnlAccounts: acctRows
          .filter((a) => (a.category === 'income' || a.category === 'expense') && a.status === 'active')
          .map((a) => ({ code: a.code, name: a.name, category: a.category })),
        businessUnits: unitRows.map((u) => ({ id: u.id, code: u.code, name: u.name })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
