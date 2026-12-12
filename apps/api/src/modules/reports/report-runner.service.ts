import { withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { REPORT_ENGINES, resolveReportVariant, sortReportRows, TOTAL_REPORT_PRESETS, type ExportReportInput } from '@tezaccount/shared';
import { DomainError, ForbiddenError } from '../../infra/errors.js';
import type { ActorRole } from '../../infra/tenant-context.js';
import { scheduleSnapshotRefresh } from '../ledger/ledger-month-snapshot-builder.helper.js';
import { canActorViewBankDetails, isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { runAnalyticsAndAuditEngine } from './engines-analytics-audit.js';
import { runErpAndAnalyticsEngine } from './engines-erp-analytics.js';
import { runFinancialStatementsEngine } from './engines-finance.js';
import { runOpsAndTaxEngine } from './engines-ops-tax.js';
import { runOrdersAndFulfillmentEngine } from './engines-orders-fulfillment.js';
import { runSalesAndPurchasesEngine } from './engines-sales-purchases.js';
import { runTaxAndWhtEngine } from './engines-tax-wht.js';
import { runTreasuryAndBudgetEngine } from './engines-treasury.js';
import { buildStrictXlsxBuffer, serializeSafeCsv } from './ooxml-xlsx.js';
import { requireEngineForRequest, requirePartyReportAccess } from './report-engine-guard.js';
import { isReportEngineEntitled, resolveOrgEntitlementsTx } from './report-entitlements.js';
import { localizeReport } from './report-localize.helper.js';
import { renderReportPdfBuffer } from './report-pdf.renderer.js';
import type { ReportExecutionResult, ReportRunRequest } from './report-types.js';

const COST_RESTRICTED_ENGINES = new Set([
  'financial_statements', 'ledger_activity', 'inventory_valuation', 'manufacturing_costing',
  'serial_trace', 'landed_cost_lc', 'projects_accounting', 'budget_variance', 'fixed_assets',
  'purchase_payables', 'tax_compliance', 'wht_compliance', 'governance_audit',
]);

type ReportActorMeta = {
  actorRole?: ActorRole;
  actorIsOrgAdmin?: boolean;
  actorId?: string;
  hideCostAndMargin?: boolean;
  actorPermissions?: Record<string, string[]>;
};

export async function getEntitledReportCatalog(db: TezAccountDb, organizationId: string) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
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
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

export async function executeReportEngine(
  db: TezAccountDb,
  req: ReportRunRequest & ReportActorMeta
): Promise<ReportExecutionResult> {
  const engine = requireEngineForRequest(req);

  const variant = resolveReportVariant(req.engineId, req.presetName);
  const effectiveDataset = variant === 'bills_pivot' ? 'purchases' : req.dataset;
  const hasAny = (keys: string[]) =>
    req.actorIsOrgAdmin === true ||
    (req.actorPermissions !== undefined
      ? keys.some((k) => Boolean(req.actorPermissions?.[k]?.includes('view')))
      : req.actorRole === 'owner' || req.actorRole === 'manager');

  const reconciliation = ['bank_reconciliation', 'bank_reconciled', 'bank_unreconciled'].includes(variant);

  requirePartyReportAccess(variant, hasAny);

  if (reconciliation && !hasAny(['bank_reconciliation'])) {
    throw new ForbiddenError('Bank reconciliation reports require bank_reconciliation:view permission');
  }

  if (req.engineId === 'governance_audit' && !hasAny(['audit_log'])) {
    throw new ForbiddenError('Audit log report requires owner, manager, or audit_log:view permission');
  }

  if ((req.engineId === 'cash_bank_reconciliation' || (req.engineId === 'analytical_crosstab' && effectiveDataset === 'bank')) && !hasAny(['bank_reports', 'bank_accounts'])) {
    throw new ForbiddenError('Banking reports require bank_reports:view or bank_accounts:view permission');
  }

  if ((req.engineId === 'financial_statements' || (req.engineId === 'analytical_crosstab' && effectiveDataset === 'nominal')) && !hasAny(['trial_balance', 'coa_nominals', 'general_reports'])) {
    throw new ForbiddenError('Financial statements require trial_balance:view or general_reports:view permission');
  }

  if (req.engineId === 'ledger_activity' && !hasAny(['gl_daybook', 'coa_nominals', 'general_reports'])) {
    throw new ForbiddenError('Ledger activity reports require gl_daybook:view or general_reports:view permission');
  }

  const staleMonthsOut = new Set<string>();
  const report = await withTenantTx(db, req.organizationId, async (tx) => {
    const hideCost = await isCostHiddenForActorTx(
      tx, req.organizationId, req.actorId, req.actorRole ?? 'owner', req.actorPermissions, req.hideCostAndMargin
    );
    const isRestrictedVariant =
      (req.engineId === 'analytical_crosstab' && (effectiveDataset === 'purchases' || effectiveDataset === 'nominal' || effectiveDataset === 'bank')) ||
      (req.engineId === 'order_pipeline' && variant.startsWith('po_')) ||
      (req.engineId === 'cash_bank_reconciliation' && (reconciliation || ['pdc_supplier', 'bank_supplier_payments'].includes(variant))) ||
      (req.engineId === 'party_statements' && variant.startsWith('supplier_'));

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

    const canViewBanks = canActorViewBankDetails({
      actorId: req.actorId, actorRole: req.actorRole ?? 'owner',
      isOrgAdmin: req.actorIsOrgAdmin, permissions: req.actorPermissions,
    });

    if (req.engineId === 'financial_statements' || req.engineId === 'ledger_activity') {
      return runFinancialStatementsEngine(tx, req, canViewBanks, staleMonthsOut);
    }

    if (['business_unit_settlement', 'cash_bank_reconciliation', 'budget_variance'].includes(req.engineId)) {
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

    if (['warranty_claims_rma', 'inventory_valuation', 'serial_trace', 'landed_cost_lc'].includes(req.engineId)) {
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
      return runAnalyticsAndAuditEngine(tx, req, canViewBanks);
    }

    return runErpAndAnalyticsEngine(tx, req);
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });

  scheduleSnapshotRefresh(db, req.organizationId, [...staleMonthsOut]);

  if (req.sort && !report.columns.some(c => c.key === req.sort?.key)) {
    throw new DomainError('Unknown report sort column', 400, 'INVALID_REPORT_SORT');
  }

  return { ...report, rows: sortReportRows(report.rows, req.sort) };
}

export async function exportReportFile(
  db: TezAccountDb,
  input: ExportReportInput & { organizationId: string } & ReportActorMeta
): Promise<{ filename: string; contentType: string; body: Buffer }> {
  const locale = input.locale ?? 'en';
  const result = localizeReport(await executeReportEngine(db, input), locale);
  const safeBase = result.engineId.replace(/[^a-z0-9_-]/gi, '_');

  if (input.format === 'csv') {
    const bom = locale === 'en' ? '' : '\uFEFF';

    return {
      filename: `${safeBase}.csv`,
      contentType: 'text/csv; charset=utf-8',
      body: Buffer.from(`${bom}${serializeSafeCsv(result.columns, result.rows)}`, 'utf8'),
    };
  }

  if (input.format === 'pdf') {
    return { filename: `${safeBase}.pdf`, contentType: 'application/pdf', body: await renderReportPdfBuffer(result, locale) };
  }

  return {
    filename: `${safeBase}.xlsx`,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    body: buildStrictXlsxBuffer({
      sheetName: result.presetName.slice(0, 31) || result.engineId,
      title: result.title,
      columns: result.columns,
      rows: result.rows,
    }),
  };
}
