import { z } from 'zod';
import { ANALYTICAL_MEASURES } from './analytical-presets.js';
import { auditUserIdSchema } from './governance-pos-schemas.js';
import { reportFilters } from './report-registry.js';
import { reportPaperSchema } from './report-paper.js';
import { validListRanges } from './list-ranges.js';
import { normalizeReportLocale, REPORT_LOCALES } from './report-i18n/report-catalogs.js';
import { isoDateSchema } from './schemas.js';

export const MAX_PROJECT_BUDGETS = 12;

const reportNumber = z.string().trim().min(1).max(80);

const reportDocType = z.enum(['SI', 'SC', 'VI', 'VC']);

const reportIds = z.array(z.string().uuid()).min(1).max(500).optional();

export const runReportSchema = z.object({
  memberName: z.string().trim().min(1).max(180).optional(),
  salePriceMode: z.enum(['fixed', 'editable']).optional(),
  auditType: z.string().trim().min(1).max(32).optional(),
  auditEntityType: z.string().trim().min(1).max(48).optional(),
  auditUserId: auditUserIdSchema.optional(),
  engineId: z.string().min(2).max(64),
  budgetId: z.string().uuid().optional(),
  budgetIds: z.array(z.string().uuid().toLowerCase()).min(1).max(MAX_PROJECT_BUDGETS)
    .refine(ids => new Set(ids).size === ids.length).optional(),
  salespersonId: z.string().uuid().optional(),
  groupField: z.number().int().min(1).max(4).optional(),
  groupBy: z.enum(['party', 'product']).optional(),
  masterFields: z.array(z.array(z.string().trim().min(1).max(80)).max(500)).length(4).optional(),
  presetName: z.string().min(1).max(160).optional(),
  fromDate: isoDateSchema.optional(),
  compareFromDate: isoDateSchema.optional(),
  compareToDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
  basis: z.enum(['accrual', 'cash']).default('accrual'),
  businessUnitId: z.string().uuid().optional(),
  branchId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  partyId: z.string().uuid().optional(),
  customerIds: reportIds,
  docType: reportDocType.optional(),
  docTypes: z.array(reportDocType).min(1).max(2).optional(),
  supplierIds: reportIds,
  productId: z.string().uuid().optional(),
  productIds: reportIds,
  bankAccountId: z.string().uuid().optional(),
  bankAccountIds: reportIds,
  bankGroup: z.enum(['account', 'bank', 'section']).optional(),
  bankDisplay: z.enum(['code', 'name', 'both']).optional(),
  includePending: z.boolean().optional(),
  warehouseId: z.string().uuid().optional(),
  serialNumber: z.string().trim().min(1).max(120).optional(),
  categoryId: z.string().uuid().optional(),
  categoryIds: reportIds,
  rateCode: z.string().trim().min(1).max(32).optional(),
  regionCode: z.string().trim().min(1).max(16).optional(),
  status: z.string().min(1).max(32).optional(),
  sort: z.object({ key: z.string().min(1).max(64), direction: z.enum(['asc', 'desc']) }).optional(),
  numberFrom: reportNumber.optional(),
  numberTo: reportNumber.optional(),
  includeOpening: z.boolean().optional(),
  includePdc: z.boolean().optional(),
  accountRole: z.enum(['customer', 'supplier']).optional(),
  activityRows: z.enum(['moving', 'nonzero']).optional(),
  excludeZero: z.boolean().optional(),
  assetCategories: z.array(z.string().trim().min(1).max(64)).min(1).max(500).optional(),
  depreciationMethods: z.array(z.enum(['slm', 'wdv'])).min(1).max(2).optional(),
  assetCategory: z.string().trim().min(1).max(64).optional(),
  depreciationMethod: z.enum(['slm', 'wdv']).optional(),
  movementType: z.enum(['produced', 'consumed']).optional(),
  measureOne: z.enum(ANALYTICAL_MEASURES).optional(),
  measureTwo: z.enum(ANALYTICAL_MEASURES).optional(),
  sectionId: z.string().uuid().optional(),
  sectionIds: reportIds,
  nominalId: z.string().uuid().optional(),
  nominalIds: reportIds,
  year: z.number().int().min(2000).max(2100).optional(),
  dataset: z.enum(['sales', 'purchases', 'bank', 'nominal']).default('sales'),
}).refine(value => {
  const f = reportFilters(value.engineId, value.presetName, value.dataset);
  const pivot = f.pivot;
  const trade = pivot?.source === 'trade';
  const types = value.docTypes ?? (value.docType ? [value.docType] : []);
  const allowed = f.bills ? ['VI', 'VC'] : ['SI', 'SC'];
  const nominal = f.nominal || pivot?.group === 'nominal' || pivot?.group === 'partyNominal';

  if (value.engineId === 'analytical_crosstab' && (!pivot || value.basis !== 'accrual' || value.branchId
    || (pivot.paired && value.measureOne && value.measureOne !== pivot.measures[0])
    || (value.projectId && pivot.source !== 'projectProfit')
    || (value.year && [value.fromDate, value.toDate].some(d => d && !d.startsWith(value.year + '-'))))) {
    return false;
  }

  return (!value.fromDate || !value.toDate || value.fromDate <= value.toDate)
    && (!(value.bankGroup || value.bankDisplay || value.includePending !== undefined) || f.variant === 'bank_grouped')
    && !(value.bankAccountId && value.bankAccountIds)
    && !(value.bankGroup === 'bank' && value.bankDisplay)
    && (!(value.compareFromDate || value.compareToDate) || (f.comparative
      && value.compareFromDate && value.compareToDate && value.compareFromDate <= value.compareToDate))
    && (!(value.auditType || value.auditEntityType || value.auditUserId) || f.variant === 'audit_log')
    && (!(value.memberName || value.salePriceMode) || f.variant === 'organization_users')
    && (f.variant !== 'organization_users' || !(value.fromDate || value.toDate || value.branchId))
    && (f.variant !== 'nominal_directory' || !(value.fromDate || value.toDate || value.branchId))
    && (f.variant !== 'periodic_balance_sheet' || !value.branchId)
    && (!value.budgetIds || (value.engineId === 'budget_variance' && f.variant === 'project_budget_comparative' && !value.projectId && !value.budgetId))
    && (!value.budgetId || value.engineId === 'budget_variance')
    && (value.engineId !== 'budget_variance' || (!value.branchId && (!value.projectId || f.variant === 'project_budget_comparative')))
    && (!value.salespersonId || f.workforce)
    && (!value.groupField || f.fieldSummary)
    && (!value.groupBy || (value.groupBy === 'party' ? f.detailGroup : f.productGroup))
    && (!value.masterFields || !!f.fieldSource)
    && (f.variant !== 'project_listing' || !(value.branchId || value.fromDate || value.toDate))
    && (!value.includeOpening || (f.includeOpening && value.fromDate))
    && (value.includePdc === undefined || f.includePdc)
    && (!value.accountRole || (f.combined && !value.partyId))
    && (!value.activityRows || f.partyActivity)
    && (value.excludeZero === undefined || f.excludeZero)
    && (!(value.assetCategory || value.depreciationMethod || value.assetCategories || value.depreciationMethods) || f.assets)
    && !(value.assetCategory && value.assetCategories) && !(value.depreciationMethod && value.depreciationMethods)
    && (!value.movementType || f.assemblyMovement)
    && (!value.measureOne || pivot?.measures.includes(value.measureOne))
    && (!value.measureTwo || (pivot?.measures.includes(value.measureTwo) && value.measureTwo !== (value.measureOne ?? pivot.measures[0])))
    && (!(value.sectionId || value.nominalId || value.sectionIds || value.nominalIds) || nominal)
    && !(value.nominalId && value.nominalIds) && !(value.sectionId && value.sectionIds)
    && (!value.partyId || (!value.customerIds && !value.supplierIds))
    && (!value.customerIds || f.sales || trade || (f.combined && value.accountRole !== 'supplier'))
    && (!value.supplierIds || f.bills || trade || (f.combined && value.accountRole !== 'customer'))
    && (!value.docType || f.docType || f.saleType)
    && (!value.docTypes || (f.docType && !value.docType))
    && new Set(types).size === types.length && types.every(type => allowed.includes(type))
    && (!(value.numberFrom || value.numberTo) || f.numbers)
    && (!value.rateCode || f.rateCode) && (!value.regionCode || f.regionCode)
    && (!value.businessUnitId || f.businessUnit)
    && !(value.productId && value.productIds) && !(value.categoryId && value.categoryIds)
    && (!(value.productId || value.productIds) || f.product) && (!(value.bankAccountId || value.bankAccountIds) || f.bank)
    && (!(value.categoryId || value.categoryIds) || f.inventory) && (!value.warehouseId || f.warehouse) && (!value.serialNumber || f.serial)
    && (!value.status || f.statuses.includes(value.status));
}, {
  path: ['engineId'], message: 'Invalid filters for selected report',
}).refine(validListRanges, {
  path: ['numberTo'], message: 'Invalid invoice number range',
});

export const exportReportSchema = runReportSchema.safeExtend({
  paper: reportPaperSchema.optional(),
  format: z.enum(['xlsx', 'csv', 'pdf']).default('xlsx'),
  locale: z.preprocess(normalizeReportLocale, z.enum(REPORT_LOCALES)).optional(),
});

export type RunReportInput = z.infer<typeof runReportSchema>;
export type ExportReportInput = z.infer<typeof exportReportSchema>;
