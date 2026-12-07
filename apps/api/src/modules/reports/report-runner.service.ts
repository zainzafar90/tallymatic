import { withTenantTx, type TallymaticDb } from '@tallymatic/db';
import { REPORT_ENGINES, resolveReportVariant, TOTAL_REPORT_PRESETS, type ExportReportInput } from '@tallymatic/shared';
import { DomainError, ForbiddenError, NotFoundError } from '../../infra/errors.js';
import type { ActorRole } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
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
import { renderReportPdfBuffer } from './report-pdf.renderer.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

const ENGINE_BY_ID = new Map(REPORT_ENGINES.map((e) => [e.id, e]));
const COST_RESTRICTED_ENGINES = new Set([
  'financial_statements',
  'ledger_activity',
  'inventory_valuation',
  'manufacturing_costing',
  'serial_trace',
  'landed_cost_lc',
  'projects_accounting',
  'budget_variance',
  'fixed_assets',
  'purchase_payables',
  'tax_compliance',
  'wht_compliance',
  'governance_audit',
]);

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
  req: ReportRunRequest & {
    actorRole?: ActorRole;
    actorId?: string;
    hideCostAndMargin?: boolean;
    actorPermissions?: Record<string, string[]>;
  }
): Promise<ReportExecutionResult> {
  const engine = ENGINE_BY_ID.get(req.engineId);

  if (!engine) {
    throw new NotFoundError(`Unknown report engine: ${req.engineId}`);
  }

  const canAudit =
    req.actorRole === 'owner' ||
    (req.actorPermissions !== undefined
      ? Boolean(req.actorPermissions.audit_log?.includes('view'))
      : req.actorRole === 'manager');

  if (req.engineId === 'governance_audit' && !canAudit) {
    throw new ForbiddenError('Audit log report requires owner, manager, or audit_log:view permission');
  }

  return withTenantTx(db, req.organizationId, async (tx) => {
    const hideCost = await isCostHiddenForActorTx(
      tx,
      req.organizationId,
      req.actorId,
      req.actorRole ?? 'owner',
      req.actorPermissions,
      req.hideCostAndMargin
    );
    const variant = resolveReportVariant(req.engineId, req.presetName);
    const isRestrictedVariant =
      (req.engineId === 'analytical_crosstab' && (req.dataset === 'purchases' || req.dataset === 'nominal' || req.dataset === 'bank' || variant === 'bills_pivot')) ||
      (req.engineId === 'order_pipeline' && variant === 'po_pending') ||
      (req.engineId === 'party_statements' && variant === 'supplier_summary');

    if (hideCost && (COST_RESTRICTED_ENGINES.has(req.engineId) || isRestrictedVariant)) {
      throw new ForbiddenError('Cost and margin reports are restricted by role or member policy');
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
      return runTreasuryAndBudgetEngine(tx, req, hideCost);
    }

    if (
      req.engineId === 'sales_register' ||
      req.engineId === 'receivables_aging' ||
      req.engineId === 'party_statements' ||
      req.engineId === 'purchase_payables'
    ) {
      return runSalesAndPurchasesEngine(tx, req, hideCost);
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
      const result = await runOpsAndTaxEngine(tx, req);

      if (hideCost && req.engineId === 'warranty_claims_rma') {
        return {
          ...result,
          columns: result.columns.filter((col) => col.key !== 'cost'),
          rows: result.rows.map((r) => {
            const copy = { ...r };

            delete copy.cost;

            return copy;
          }),
        };
      }

      return result;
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
  input: ExportReportInput & {
    organizationId: string;
    actorRole?: ActorRole;
    actorId?: string;
    hideCostAndMargin?: boolean;
    actorPermissions?: Record<string, string[]>;
  }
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

  if (input.format === 'pdf') {
    const pdf = await renderReportPdfBuffer(result);

    return {
      filename: `${safeBase}.pdf`,
      contentType: 'application/pdf',
      body: pdf,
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
