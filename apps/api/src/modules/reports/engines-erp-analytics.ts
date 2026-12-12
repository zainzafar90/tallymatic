import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { workforceReport } from './workforce-report.js';
import { and, eq } from 'drizzle-orm';
import { computeProfitAndLoss, type LedgerAccount } from '@tezaccount/accounting-core';
import {
  accounts,
  journalEntries,
  journalLines,
  projects,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber, resolveReportVariant, type AccountCategory } from '@tezaccount/shared';
import { assembleJournalEntries } from '../ledger/accounting-rows.helper.js';
import { buildCashSettlementLinksTx } from '../ledger/cash-basis-links.js';
import { assertOrgBranchTx } from '../../infra/request-branch.js';
import { runAssemblyReport } from './assembly-report.js';
import { runAssetReport } from './asset-report.js';
import { runProjectReport } from './project-report.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function runErpAndAnalyticsEngine(
  tx: TezAccountTx,
  req: ReportRunRequest,
  canViewBanks: boolean
): Promise<ReportExecutionResult> {
  const variant = resolveReportVariant(req.engineId, req.presetName);

  if (req.engineId === 'workforce_commissions') {
    return workforceReport(tx, req, variant);
  }

  if (req.branchId) {
    await assertOrgBranchTx(tx, req.organizationId, req.branchId, { activeOnly: false });
  }

  if (req.engineId === 'projects_accounting' && variant !== 'project_pnl') {
    return runProjectReport(tx, req, variant, canViewBanks);
  }

  if (req.engineId === 'projects_accounting') {
    const org = req.organizationId;
    const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, org);
    const [projRows, acctRows, entryRows, lineRows] = await Promise.all([
      tx.select().from(projects).where(and(eq(projects.organizationId, org), req.projectId ? eq(projects.id, req.projectId) : undefined)),
      tx.select().from(accounts).where(eq(accounts.organizationId, org)),
      tx.select().from(journalEntries).where(eq(journalEntries.organizationId, org)),
      tx.select().from(journalLines).where(and(eq(journalLines.organizationId, org), req.branchId ? eq(journalLines.branchId, req.branchId) : undefined)),
    ]);
    const codeById = new Map(acctRows.map((a) => [a.id, a.code]));
    const catalog = new Map<string, LedgerAccount>(
      acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }])
    );
    const entries = assembleJournalEntries(entryRows, lineRows, codeById);
    const cashSettlements =
      req.basis === 'cash'
        ? await buildCashSettlementLinksTx(tx, org, { fromDate: req.fromDate, toDate: req.toDate })
        : undefined;
    const rows = projRows.map((p) => {
      const pnl = computeProfitAndLoss(entries, catalog, {
        projectId: p.id,
        fromDate: req.fromDate,
        toDate: req.toDate,
        basis: req.basis,
        cashSettlements,
      });

      return {
        code: p.code,
        project: p.name,
        status: p.status,
        budget: minorToNumber(p.budgetMinor, baseDigits),
        revenue: minorToNumber(pnl.revenueMinor, baseDigits),
        expense: minorToNumber(pnl.costOfSalesMinor + pnl.operatingExpensesMinor, baseDigits),
        netProfit: minorToNumber(pnl.netProfitMinor, baseDigits),
      };
    });

    const setup = !rows.length && !req.projectId;
    const fallback = rows.length ? 'ok' : 'empty_period';

    return {
      engineId: req.engineId,
      title: 'Project Accounting & Profitability',
      presetName: req.presetName ?? 'Project Profit & Loss Account',
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: setup ? 'missing_prerequisite' : fallback,
      nextStepHint: setup ? 'Create a project in Projects & Budgets first.' : undefined,
      hintCode: setup ? 'projects_setup' : undefined,
      columns: [
        { key: 'code', label: 'Code', type: 'string' },
        { key: 'project', label: 'Project', type: 'string' },
        { key: 'status', label: 'Status', type: 'string' },
        { key: 'budget', label: 'Budget', type: 'number' },
        { key: 'revenue', label: 'Revenue', type: 'number' },
        { key: 'expense', label: 'Expense', type: 'number' },
        { key: 'netProfit', label: 'Net Profit', type: 'number' },
      ],
      rows,
      totals: { projects: rows.length },
    };
  }

  if (req.engineId === 'manufacturing_costing') {
    return runAssemblyReport(tx, req, variant);
  }

  return runAssetReport(tx, req, variant);
}
