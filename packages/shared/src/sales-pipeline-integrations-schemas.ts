import { z } from 'zod';
import { validListRanges } from './list-ranges.js';
import { normalizeReportLocale, REPORT_LOCALES } from './report-i18n/report-catalogs.js';
import { decimalMoneySchema, isoDateSchema, minQtySchema, positiveMoneySchema } from './schemas.js';

const reportNumber = z.string().trim().min(1).max(80);

export const runReportSchema = z.object({
  engineId: z.string().min(2).max(64),
  presetName: z.string().min(1).max(160).optional(),
  fromDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
  basis: z.enum(['accrual', 'cash']).default('accrual'),
  businessUnitId: z.string().uuid().optional(),
  branchId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  partyId: z.string().uuid().optional(),
  customerIds: z.array(z.string().uuid()).min(1).max(500).optional(),
  docType: z.enum(['SI', 'SC']).optional(),
  numberFrom: reportNumber.optional(),
  numberTo: reportNumber.optional(),
  year: z.number().int().min(2000).max(2100).optional(),
  dataset: z.enum(['sales', 'purchases', 'bank', 'nominal']).default('sales'),
}).refine(value => !value.partyId || !value.customerIds, {
  path: ['customerIds'], message: 'Choose either partyId or customerIds',
}).refine(value => value.engineId === 'sales_register' || !(value.customerIds || value.docType || value.numberFrom || value.numberTo), {
  path: ['engineId'], message: 'Sales Register filters require the Sales Register report',
}).refine(validListRanges, {
  path: ['numberTo'], message: 'Invalid invoice number range',
});

export const exportReportSchema = runReportSchema.safeExtend({
  format: z.enum(['xlsx', 'csv', 'pdf']).default('xlsx'),
  locale: z.preprocess(normalizeReportLocale, z.enum(REPORT_LOCALES)).optional(),
});

export const salesPipelineLineSchema = z.object({
  productId: z.string().uuid(),
  businessUnitId: z.string().uuid().optional(),
  qty: minQtySchema,
  unitPriceMajor: decimalMoneySchema.optional(),
  itemDiscountPct: z.number().min(0).max(100).default(0),
  taxPct: z.number().min(0).max(100).default(0),
});

export const createSalesPipelineDocSchema = z.object({
  docType: z.enum(['SQ', 'SO']).default('SQ'),
  customerId: z.string().uuid(),
  salespersonId: z.string().uuid().optional(),
  docDate: isoDateSchema,
  dueDate: isoDateSchema.optional(),
  reference: z.string().trim().max(120).optional(),
  notes: z.string().max(500).optional(),
  lines: z.array(salesPipelineLineSchema).min(1).max(50),
});

export const dispatchSalesOrderSchema = z.object({
  docDate: isoDateSchema,
  warehouseId: z.string().uuid().optional(),
  notes: z.string().max(400).optional(),
});

export const SALES_CREDIT_REFUND_MODES = ['credit_khata', 'cash_refund'] as const;
export type SalesCreditRefundMode = (typeof SALES_CREDIT_REFUND_MODES)[number];

export const createSalesCreditSchema = z.object({
  invoiceId: z.string().uuid(),
  creditDate: isoDateSchema,
  restockType: z.enum(['good_stock', 'quarantine_claim']).default('good_stock'),
  refundMode: z.enum(SALES_CREDIT_REFUND_MODES).optional(),
  refundBankAccountCode: z.string().trim().min(2).max(20).optional(),
  notes: z.string().max(400).optional(),
  lines: z
    .array(
      z.object({
        invoiceLineId: z.string().uuid().optional(),
        productId: z.string().uuid(),
        qty: minQtySchema,
      })
    )
    .min(1)
    .max(50),
});

export const updateOrgPlanSchema = z.object({
  planCode: z.enum(['starter', 'prime', 'advanced_plus', 'executive', 'enterprise_all_unlocked']),
  billingCycle: z.enum(['monthly', 'annual']).default('monthly'),
});

export const toggleOrgAddonSchema = z.object({
  addonKey: z.enum([
    'addon_analytical',
    'addon_fbr_live',
    'addon_whatsapp',
    'addon_shopify',
    'addon_online_payments',
  ]),
  enabled: z.boolean(),
});

export const configureIntegrationSchema = z.object({
  provider: z.enum(['shopify', 'whatsapp', 'email_smtp', 'sms', 'online_payments']),
  displayName: z.string().min(2).max(120),
  enabled: z.boolean(),
  config: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  webhookSecret: z.string().min(8).max(128).optional(),
});

export const queueOutboundMessageSchema = z.object({
  channel: z.enum(['whatsapp', 'email', 'sms']),
  recipient: z.string().min(3).max(180),
  subject: z.string().max(200).optional(),
  body: z.string().min(1).max(2000),
  entityType: z.string().max(48).optional(),
  entityId: z.string().uuid().optional(),
});

export const octalImportSchema = z.object({
  entityType: z.enum([
    'customers',
    'suppliers',
    'products_opening_stock',
    'opening_balances',
    'coa',
    'price_lists',
    'customer_opening_balances',
    'supplier_opening_balances',
  ]),
  sourceFormat: z.enum(['octal_csv', 'json']).default('octal_csv'),
  dryRun: z.boolean().default(false),
  entryDate: isoDateSchema.optional(),
  csvText: z.string().min(3).max(5_000_000),
});

export const portalPaymentNotifySchema = z.object({
  invoiceId: z.string().uuid().optional(),
  provider: z.enum(['bank_transfer', 'jazzcash', 'easypaisa', 'card']).default('bank_transfer'),
  referenceNo: z.string().min(2).max(120),
  amountMajor: positiveMoneySchema,
  notes: z.string().max(300).optional(),
});

export const shopifyOrderWebhookSchema = z.object({
  orderNumber: z.string().min(1).max(64),
  customerExternalId: z.string().min(1).max(120).optional(),
  customerName: z.string().min(1).max(160),
  customerEmail: z.string().email().optional(),
  orderDate: isoDateSchema,
  lines: z
    .array(
      z.object({
        sku: z.string().min(1).max(64),
        qty: minQtySchema,
        unitPriceMajor: positiveMoneySchema,
      })
    )
    .min(1),
});

export type RunReportInput = z.infer<typeof runReportSchema>;
export type ExportReportInput = z.infer<typeof exportReportSchema>;
export type CreateSalesPipelineDocInput = z.infer<typeof createSalesPipelineDocSchema>;
export type CreateSalesCreditInput = z.infer<typeof createSalesCreditSchema>;
export type OctalImportInput = z.infer<typeof octalImportSchema>;
