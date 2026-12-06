import { and, eq } from 'drizzle-orm';
import { orgMemberPolicies, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import { REPORT_ENGINES, TOTAL_REPORT_PRESETS, type ExportReportInput } from '@tallymatic/shared';
import { DomainError, ForbiddenError, NotFoundError } from '../../infra/errors.js';
import type { ActorRole } from '../../infra/tenant-context.js';
import { runAnalyticsAndAuditEngine } from './engines-analytics-audit.js';
import { runErpAndAnalyticsEngine } from './engines-erp-analytics.js';
import { runFinancialStatementsEngine } from './engines-finance.js';
import { runOpsAndTaxEngine } from './engines-ops-tax.js';
import { runOrdersAndFulfillmentEngine } from './engines-orders-fulfillment.js';
import { runSalesAndPurchasesEngine } from './engines-sales-purchases.js';
import { runTaxAndWhtEngine } from './engines-tax-wht.js';
import { runTreasuryAndBudgetEngine } from './engines-treasury.js';
import { buildStrictXlsxBuffer, serializeSafeCsv } from './ooxml-xlsx.js';
import { isReportEngineEntitled, resolveOrgEntitlementsTx } from './report-entitlements.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

const ENGINE_BY_ID = new Map(REPORT_ENGINES.map((e) => [e.id, e]));

export async function getEntitledReportCatalog(db: TallymaticDb, organizationId: string) {
  return withTenantTx(db, organizationId, async (tx) => {
    const entitlements = await resolveOrgEntitlementsTx(tx, organizationId);

    return {
      planCode: entitlements.planCode,
      planName: entitlements.planName,
      enabledAddons: entitlements.enabledAddons,
      totalEngines: REPORT_ENGINES.length,
      totalPresets: TOTAL_REPORT_PRESETS,
      engines: REPORT_ENGINES.map((engine) => ({
        ...engine,
        entitled: isReportEngineEntitled(entitlements, engine),
      })),
    };
  });
}

export async function executeReportEngine(
  db: TallymaticDb,
  req: ReportRunRequest & { actorRole?: ActorRole; actorId?: string }
): Promise<ReportExecutionResult> {
  const engine = ENGINE_BY_ID.get(req.engineId);

  if (!engine) {
    throw new NotFoundError(`Unknown report engine: ${req.engineId}`);
  }

  if (req.engineId === 'governance_audit' && req.actorRole !== 'owner' && req.actorRole !== 'manager') {
    throw new ForbiddenError('Audit log report requires owner or manager role');
  }

  return withTenantTx(db, req.organizationId, async (tx) => {
    if (req.actorId && (req.engineId === 'inventory_valuation' || req.engineId === 'manufacturing_costing')) {
      const [policy] = await tx
        .select({ hideCostAndMargin: orgMemberPolicies.hideCostAndMargin })
        .from(orgMemberPolicies)
        .where(and(eq(orgMemberPolicies.organizationId, req.organizationId), eq(orgMemberPolicies.userId, req.actorId)))
        .limit(1);

      if (policy?.hideCostAndMargin) {
        throw new ForbiddenError('Cost and margin reports are restricted by member policy');
      }
    }

    const entitlements = await resolveOrgEntitlementsTx(tx, req.organizationId);

    if (!isReportEngineEntitled(entitlements, engine)) {
      throw new DomainError(
        `Report engine "${engine.name}" requires ${engine.planRequired} plan or add-on`,
        403,
        'PLAN_UPGRADE_REQUIRED'
      );
    }

    if (req.engineId === 'financial_statements' || req.engineId === 'ledger_activity') {
      return runFinancialStatementsEngine(tx, req);
    }

    if (
      req.engineId === 'business_unit_settlement' ||
      req.engineId === 'cash_bank_reconciliation' ||
      req.engineId === 'budget_variance'
    ) {
      return runTreasuryAndBudgetEngine(tx, req);
    }

    if (
      req.engineId === 'sales_register' ||
      req.engineId === 'receivables_aging' ||
      req.engineId === 'party_statements' ||
      req.engineId === 'purchase_payables'
    ) {
      return runSalesAndPurchasesEngine(tx, req);
    }

    if (req.engineId === 'order_pipeline' || req.engineId === 'fulfillment_notes') {
      return runOrdersAndFulfillmentEngine(tx, req);
    }

    if (
      req.engineId === 'warranty_claims_rma' ||
      req.engineId === 'inventory_valuation' ||
      req.engineId === 'serial_trace' ||
      req.engineId === 'landed_cost_lc'
    ) {
      return runOpsAndTaxEngine(tx, req);
    }

    if (req.engineId === 'tax_compliance' || req.engineId === 'wht_compliance') {
      return runTaxAndWhtEngine(tx, req);
    }

    if (req.engineId === 'analytical_crosstab' || req.engineId === 'governance_audit') {
      return runAnalyticsAndAuditEngine(tx, req);
    }

    return runErpAndAnalyticsEngine(tx, req);
  });
}

export async function exportReportFile(
  db: TallymaticDb,
  input: ExportReportInput & { organizationId: string; actorRole?: ActorRole; actorId?: string }
): Promise<{ filename: string; contentType: string; body: Buffer }> {
  const result = await executeReportEngine(db, input);
  const safeBase = result.engineId.replace(/[^a-z0-9_-]/gi, '_');

  if (input.format === 'csv') {
    const csv = serializeSafeCsv(result.columns, result.rows);

    return {
      filename: `${safeBase}.csv`,
      contentType: 'text/csv; charset=utf-8',
      body: Buffer.from(csv, 'utf8'),
    };
  }

  const xlsx = buildStrictXlsxBuffer({
    sheetName: result.presetName.slice(0, 31) || result.engineId,
    title: result.title,
    columns: result.columns,
    rows: result.rows,
  });

  return {
    filename: `${safeBase}.xlsx`,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    body: xlsx,
  };
}
