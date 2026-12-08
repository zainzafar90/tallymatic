import { z } from 'zod';
import { createCombinedInvoiceSchema, positiveMoneySchema } from './schemas.js';

export const smartModulesSchema = z.object({
  divisions: z.boolean().default(true),
  warranty: z.boolean().default(true),
  priceLists: z.boolean().default(true),
  chequePrinting: z.boolean().default(true),
  workforce: z.boolean().default(true),
  pos: z.boolean().default(false),
  projects: z.boolean().default(false),
  manufacturing: z.boolean().default(false),
  fixedAssets: z.boolean().default(false),
  fx: z.boolean().default(false),
});

export const smartPreferencesSchema = z.object({
  defaultInvoiceTemplate: z.enum(['mini', 'urdu', 'a4_en']).default('mini'),
  warnOnOversale: z.boolean().default(true),
  roundOffSales: z.boolean().default(false),
  dateFormat: z.enum(['dd/mm/yyyy', 'yyyy-mm-dd']).default('dd/mm/yyyy'),
});

export const updateSmartSettingsSchema = z.object({
  modules: smartModulesSchema.partial().optional(),
  preferences: smartPreferencesSchema.partial().optional(),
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

export const upsertPriceListRatesSchema = z.object({
  items: z.array(priceListItemInputSchema).min(1).max(500),
});

export const assignPriceListCustomersSchema = z.object({
  customerIds: z.array(z.string().uuid()).max(500),
});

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
export type BatchCreateInvoicesInput = z.infer<typeof batchCreateInvoicesSchema>;
