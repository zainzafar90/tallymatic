import { z } from 'zod';
import { barcodeTemplatesSchema } from './barcode-templates.js';
import { reportPrintPreferences } from './report-paper.js';
import { printTemplatesSchema } from './print-templates.js';
import { createCombinedInvoiceSchema, positiveMoneySchema } from './schemas.js';

const smartModulesBaseShape = {
  divisions: z.boolean(),
  warranty: z.boolean(),
  priceLists: z.boolean(),
  chequePrinting: z.boolean(),
  workforce: z.boolean(),
  pos: z.boolean(),
  projects: z.boolean(),
  manufacturing: z.boolean(),
  fixedAssets: z.boolean(),
  fx: z.boolean(),
  quotations: z.boolean(),
  orders: z.boolean(),
  purchaseOrders: z.boolean(),
  pdc: z.boolean(),
};

export const documentTemplateSchema = z.enum(['a4', 'mini80mm']);
export type DocumentTemplate = z.infer<typeof documentTemplateSchema>;

const documentPreferences = {
  salesOrderTemplate: documentTemplateSchema,
  purchaseOrderTemplate: documentTemplateSchema,
  dispatchTemplate: documentTemplateSchema,
  journalTemplate: documentTemplateSchema,
};

export type DocumentPreferences = Record<keyof typeof documentPreferences, DocumentTemplate>;

export const DOCUMENT_PRINT_DEFAULTS: DocumentPreferences = {
  salesOrderTemplate: 'a4',
  purchaseOrderTemplate: 'a4',
  dispatchTemplate: 'a4',
  journalTemplate: 'a4',
};

const templatePreferences = {
  barcodeTemplates: barcodeTemplatesSchema.optional(),
  printTemplates: printTemplatesSchema.optional(),
};

const smartPreferencesBaseShape = {
  ...templatePreferences,
  ...reportPrintPreferences,
  ...documentPreferences,
  defaultInvoiceTemplate: z.enum(['mini', 'urdu', 'a4_en']),
  warnOnOversale: z.boolean(),
  roundOffSales: z.boolean(),
  dateFormat: z.enum(['dd-mm-yyyy', 'dd/mm/yyyy', 'yyyy-mm-dd']),
  zeroCreditLimitPolicy: z.enum(['unlimited', 'block_credit']),
  allowPosCreditSales: z.boolean(),
};

export const smartModulesSchema = z.object({
  divisions: smartModulesBaseShape.divisions.default(true),
  warranty: smartModulesBaseShape.warranty.default(true),
  priceLists: smartModulesBaseShape.priceLists.default(true),
  chequePrinting: smartModulesBaseShape.chequePrinting.default(true),
  workforce: smartModulesBaseShape.workforce.default(true),
  pos: smartModulesBaseShape.pos.default(false),
  projects: smartModulesBaseShape.projects.default(false),
  manufacturing: smartModulesBaseShape.manufacturing.default(false),
  fixedAssets: smartModulesBaseShape.fixedAssets.default(false),
  fx: smartModulesBaseShape.fx.default(false),
  quotations: smartModulesBaseShape.quotations.default(true),
  orders: smartModulesBaseShape.orders.default(true),
  purchaseOrders: smartModulesBaseShape.purchaseOrders.default(true),
  pdc: smartModulesBaseShape.pdc.default(true),
});

export const smartPreferencesSchema = z.object({
  barcodeTemplates: smartPreferencesBaseShape.barcodeTemplates,
  printTemplates: smartPreferencesBaseShape.printTemplates,
  ...reportPrintPreferences,
  salesOrderTemplate: documentTemplateSchema.default('a4'),
  purchaseOrderTemplate: documentTemplateSchema.default('a4'),
  dispatchTemplate: documentTemplateSchema.default('a4'),
  journalTemplate: documentTemplateSchema.default('a4'),
  defaultInvoiceTemplate: smartPreferencesBaseShape.defaultInvoiceTemplate.default('mini'),
  warnOnOversale: smartPreferencesBaseShape.warnOnOversale.default(true),
  roundOffSales: smartPreferencesBaseShape.roundOffSales.default(false),
  dateFormat: smartPreferencesBaseShape.dateFormat.default('dd-mm-yyyy'),
  zeroCreditLimitPolicy: smartPreferencesBaseShape.zeroCreditLimitPolicy.default('unlimited'),
  allowPosCreditSales: smartPreferencesBaseShape.allowPosCreditSales.default(true),
});

/* Patch schema MUST NOT carry .default() or omitted keys wipe previously toggled flags */
export const updateSmartSettingsSchema = z.object({
  modules: z.object(smartModulesBaseShape).partial().optional(),
  preferences: z.object(smartPreferencesBaseShape).partial().optional(),
  expectedTemplates: z.object(templatePreferences).strict().optional(),
  favouriteReports: z.array(z.string().min(1).max(160)).max(80).optional(),
});

export const priceListItemInputSchema = z.object({
  productId: z.string().uuid(),
  customPriceMajor: positiveMoneySchema,
  overrideDiscounts: z.boolean().default(false),
});

export const createPriceListSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).optional(),
  isDefault: z.boolean().default(false),
  items: z.array(priceListItemInputSchema).max(500).default([]),
  customerIds: z.array(z.string().uuid()).max(500).default([]),
});

export const updatePriceListSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(400).nullable().optional(),
  isDefault: z.boolean().optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

export const upsertPriceListRatesSchema = z.object({
  items: z.array(priceListItemInputSchema).min(1).max(500),
});

export const assignPriceListCustomersSchema = z.object({
  customerIds: z.array(z.string().uuid()).max(500),
  scopeCustomerIds: z.array(z.string().uuid()).min(1).max(500).optional(),
}).refine(({ customerIds, scopeCustomerIds }) => {
  const scope = new Set(scopeCustomerIds);

  return !scopeCustomerIds || customerIds.every((id) => scope.has(id));
}, { message: 'Every assigned customer must be in the requested scope' });

export const batchCreateInvoicesSchema = z.object({
  invoices: z.array(createCombinedInvoiceSchema).min(1).max(25),
});

export const dashboardPeriodSchema = z
  .enum(['week', 'last_week', 'month', 'last_month', 'q1', 'q2', 'q3', 'q4', 'fy', 'all'])
  .default('fy');

export type SmartModulesInput = z.infer<typeof smartModulesSchema>;
export type SmartPreferencesInput = z.infer<typeof smartPreferencesSchema>;
export type UpdateSmartSettingsInput = z.infer<typeof updateSmartSettingsSchema>;
export type CreatePriceListInput = z.infer<typeof createPriceListSchema>;
export type UpdatePriceListInput = z.infer<typeof updatePriceListSchema>;
export type BatchCreateInvoicesInput = z.infer<typeof batchCreateInvoicesSchema>;
