import { desc } from 'drizzle-orm';
import { computeProfitAndLoss, type LedgerAccount } from '@tezaccount/accounting-core';
import {
  accounts,
  assemblyJobs,
  employees,
  fixedAssets,
  journalEntries,
  journalLines,
  products,
  projects,
  salesInvoices,
  salesTargets,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber, resolveReportVariant, type AccountCategory } from '@tezaccount/shared';
import { assembleJournalEntries } from '../ledger/accounting-rows.helper.js';
import { buildCashSettlementLinksTx } from '../ledger/cash-basis-links.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

export async function runErpAndAnalyticsEngine(
  tx: TezAccountTx,
  req: ReportRunRequest
): Promise<ReportExecutionResult> {
  if (req.engineId === 'workforce_commissions') {
    const variant = resolveReportVariant(req.engineId, req.presetName);
    const [empRows, invRows, tgtRows] = await Promise.all([
      tx.select().from(employees),
      tx.select().from(salesInvoices),
      tx.select().from(salesTargets),
    ]);
    const validInvs = invRows.filter((i) => i.docType === 'SI' && i.status !== 'voided' && i.origin !== 'opening_balance');

    if (variant === 'commissions') {
      const empById = new Map(empRows.map((e) => [e.id, e]));
      const rows = validInvs
        .filter((i) => i.salespersonId && i.commissionMinor > 0n)
        .map((i) => {
          const emp = i.salespersonId ? empById.get(i.salespersonId) : undefined;

          return {
            date: i.invoiceDate, invoiceNo: i.invoiceNumber, salesperson: emp?.name ?? 'Salesperson',
            ratePct: (emp?.commissionRateBps ?? 0) / 100, invoiceTotal: minorToNumber(i.totalMinor),
            commission: minorToNumber(i.commissionMinor),
          };
        });

      return {
        engineId: req.engineId, title: 'Salesperson Commission Statement',
        presetName: req.presetName ?? 'Commission Statement', basis: req.basis,
        generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
        columns: [
          { key: 'date', label: 'Date', type: 'string' }, { key: 'invoiceNo', label: 'Invoice #', type: 'string' },
          { key: 'salesperson', label: 'Salesperson', type: 'string' }, { key: 'ratePct', label: 'Rate %', type: 'number' },
          { key: 'invoiceTotal', label: 'Invoice Total', type: 'number' }, { key: 'commission', label: 'Commission', type: 'number' },
        ],
        rows,
        totals: { entries: rows.length },
      };
    }

    const rows = empRows.map((e) => {
      const empInvs = validInvs.filter((i) => i.salespersonId === e.id);
      const revenue = empInvs.reduce((a, i) => a + i.totalMinor, 0n);
      const comm = empInvs.reduce((a, i) => a + i.commissionMinor, 0n);
      const target = tgtRows.find((t) => t.employeeId === e.id)?.revenueTargetMinor ?? 0n;
      const attainmentPct = target > 0n ? Number(((Number(revenue) / Number(target)) * 100).toFixed(1)) : 0;

      return {
        code: e.code, employee: e.name, target: minorToNumber(target),
        achieved: minorToNumber(revenue), attainmentPct, commission: minorToNumber(comm),
      };
    });

    return {
      engineId: req.engineId, title: 'Workforce Sales Targets vs Actual',
      presetName: req.presetName ?? 'Sales Target vs Actual', basis: req.basis,
      generatedAt: new Date().toISOString(), emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'code', label: 'Code', type: 'string' }, { key: 'employee', label: 'Salesperson', type: 'string' },
        { key: 'target', label: 'Target', type: 'number' }, { key: 'achieved', label: 'Actual Sales', type: 'number' },
        { key: 'attainmentPct', label: 'Attainment %', type: 'number' }, { key: 'commission', label: 'Commission', type: 'number' },
      ],
      rows,
      totals: { employees: rows.length },
    };
  }

  if (req.engineId === 'projects_accounting') {
    const [projRows, acctRows, entryRows, lineRows] = await Promise.all([
      tx.select().from(projects),
      tx.select().from(accounts),
      tx.select().from(journalEntries),
      tx.select().from(journalLines),
    ]);
    const codeById = new Map(acctRows.map((a) => [a.id, a.code]));
    const catalog = new Map<string, LedgerAccount>(
      acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }])
    );
    const entries = assembleJournalEntries(entryRows, lineRows, codeById);
    const cashSettlements =
      req.basis === 'cash'
        ? await buildCashSettlementLinksTx(tx, { fromDate: req.fromDate, toDate: req.toDate })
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
        budget: minorToNumber(p.budgetMinor),
        revenue: minorToNumber(pnl.revenueMinor),
        expense: minorToNumber(pnl.costOfSalesMinor + pnl.operatingExpensesMinor),
        netProfit: minorToNumber(pnl.netProfitMinor),
      };
    });

    return {
      engineId: req.engineId,
      title: 'Project Accounting & Profitability',
      presetName: req.presetName ?? 'Project Profit & Loss Account',
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: rows.length === 0 ? 'missing_prerequisite' : 'ok',
      nextStepHint: rows.length === 0 ? 'Create a project in Projects & Budgets first.' : undefined,
      hintCode: rows.length === 0 ? 'projects_setup' : undefined,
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
    const [jobRows, prodRows] = await Promise.all([
      tx.select().from(assemblyJobs).orderBy(desc(assemblyJobs.jobDate)),
      tx.select().from(products),
    ]);
    const prodById = new Map(prodRows.map((p) => [p.id, p.name]));
    const rows = jobRows.map((j) => ({
      jobNo: j.jobNumber,
      date: j.jobDate,
      finishedProduct: prodById.get(j.finishedProductId) ?? 'Item',
      qtyProduced: Number(j.qtyProducedBase),
      materialCost: minorToNumber(j.materialCostMinor),
      overhead: minorToNumber(j.overheadCostMinor),
      totalCost: minorToNumber(j.totalCostMinor),
    }));

    return {
      engineId: req.engineId,
      title: 'Manufacturing & Assembly Costing',
      presetName: req.presetName ?? 'Assembly Jobs List',
      basis: req.basis,
      generatedAt: new Date().toISOString(),
      emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
      columns: [
        { key: 'jobNo', label: 'Job #', type: 'string' },
        { key: 'date', label: 'Date', type: 'string' },
        { key: 'finishedProduct', label: 'Finished Product', type: 'string' },
        { key: 'qtyProduced', label: 'Qty', type: 'number' },
        { key: 'materialCost', label: 'Materials', type: 'number' },
        { key: 'overhead', label: 'Overhead', type: 'number' },
        { key: 'totalCost', label: 'Total Cost', type: 'number' },
      ],
      rows,
      totals: { jobs: rows.length },
    };
  }

  const assetRows = await tx.select().from(fixedAssets);
  const rows = assetRows
    .filter((a) => !req.branchId || a.branchId === req.branchId)
    .map((a) => ({
      code: a.assetCode, name: a.name, category: a.category, method: a.depreciationMethod,
      acquired: a.acquisitionDate, cost: minorToNumber(a.costMinor),
      openingDep: minorToNumber(a.openingAccumulatedDepMinor),
      accumDep: minorToNumber(a.accumulatedDepMinor),
      nbv: minorToNumber(a.costMinor - a.accumulatedDepMinor), status: a.status,
    }));

  return {
    engineId: req.engineId,
    title: 'Fixed Assets Register & NBV Schedule',
    presetName: req.presetName ?? 'Fixed Asset Register',
    basis: req.basis,
    generatedAt: new Date().toISOString(),
    emptyReason: rows.length === 0 ? 'empty_period' : 'ok',
    columns: [
      { key: 'code', label: 'Asset Code', type: 'string' }, { key: 'name', label: 'Asset Name', type: 'string' },
      { key: 'category', label: 'Category', type: 'string' }, { key: 'method', label: 'Method', type: 'string' },
      { key: 'acquired', label: 'Acquired', type: 'string' }, { key: 'cost', label: 'Cost', type: 'number' },
      { key: 'openingDep', label: 'Opening Dep', type: 'number' }, { key: 'accumDep', label: 'Accum Dep', type: 'number' },
      { key: 'nbv', label: 'Net Book Value', type: 'number' }, { key: 'status', label: 'Status', type: 'string' },
    ],
    rows,
    totals: { assets: rows.length },
  };
}
