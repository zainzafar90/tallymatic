import { z } from 'zod';
import { WARRANTY_CAP_POLICIES } from './enums.js';
import { decimalMoneySchema, minorStringSchema } from './schemas.js';

const masterStatusSchema = z.enum(['active', 'inactive']);
const hexColorSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Expected 6-digit hex color');

export const onboardOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(160),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]{2,64}$/, 'Slug must use lowercase letters, digits, or hyphens')
    .optional(),
  businessUnitLabel: z.string().trim().min(2).max(64).default('Division'),
});

export const createCustomerSchema = z.object({
  accountNumber: z.string().trim().min(2).max(40).optional(),
  businessName: z.string().trim().min(2).max(255),
  contactName: z.string().trim().max(200).optional(),
  email: z.string().trim().email().optional(),
  phone: z.string().trim().max(40).optional(),
  mobile: z.string().trim().max(40).optional(),
  billingAddress: z.string().trim().max(500).optional(),
  termDays: z.number().int().min(0).max(3650).default(0),
  creditLimitMajor: decimalMoneySchema.optional(),
  creditLimitMinor: minorStringSchema.optional(),
  defaultDiscountPct: z.number().min(0).max(100).default(0),
  ntn: z.string().trim().max(40).optional(),
  stn: z.string().trim().max(40).optional(),
  cnic: z.string().trim().max(40).optional(),
  isTaxFiler: z.boolean().default(true),
  portalEnabled: z.boolean().optional(),
  linkedSupplierId: z.string().uuid().nullable().optional(),
});

export const updateCustomerSchema = createCustomerSchema
  .partial()
  .extend({ status: masterStatusSchema.optional() });

export const createSupplierSchema = z.object({
  accountNumber: z.string().trim().min(2).max(40).optional(),
  businessName: z.string().trim().min(2).max(255),
  contactName: z.string().trim().max(200).optional(),
  email: z.string().trim().email().optional(),
  phone: z.string().trim().max(40).optional(),
  mobile: z.string().trim().max(40).optional(),
  billingAddress: z.string().trim().max(500).optional(),
  termDays: z.number().int().min(0).max(3650).default(0),
  defaultWhtRateCode: z.string().trim().max(24).nullable().optional(),
  defaultSupplierWarrantyDays: z.number().int().min(0).max(3650).nullable().optional(),
  ntn: z.string().trim().max(40).optional(),
  stn: z.string().trim().max(40).optional(),
  isTaxFiler: z.boolean().default(true),
  linkedCustomerId: z.string().uuid().nullable().optional(),
});

export const updateSupplierSchema = createSupplierSchema
  .partial()
  .extend({ status: masterStatusSchema.optional() });

export const createProductSchema = z.object({
  code: z.string().trim().min(2).max(64).optional(),
  sku: z.string().trim().max(80).optional(),
  barcode: z.string().trim().max(120).optional(),
  hsCode: z.string().trim().max(32).optional(),
  name: z.string().trim().min(2).max(255),
  productType: z.enum(['stock', 'service', 'assembly']).default('stock'),
  categoryId: z.string().uuid().nullable().optional(),
  defaultBusinessUnitId: z.string().uuid().optional(),
  baseUomId: z.string().uuid().optional(),
  salePriceMajor: decimalMoneySchema.optional(),
  salePriceMinor: minorStringSchema.optional(),
  purchaseCostMajor: decimalMoneySchema.optional(),
  purchaseCostMinor: minorStringSchema.optional(),
  lowStockThreshold: z.number().int().min(0).default(0),
  preferredSupplierId: z.string().uuid().nullable().optional(),
  trackLots: z.boolean().default(true),
  trackSerials: z.boolean().default(false),
  trackShelfExpiry: z.boolean().default(false),
  defaultShelfLifeDays: z.number().int().min(0).max(3650).nullable().optional(),
  defaultSupplierWarrantyDays: z.number().int().min(0).max(3650).nullable().optional(),
  defaultCustomerWarrantyDays: z.number().int().min(0).max(3650).nullable().optional(),
  warrantyCapPolicy: z.enum(WARRANTY_CAP_POLICIES).default('capped_by_supplier'),
  supplierWarrantyBufferDays: z.number().int().min(0).max(365).default(0),
});

export const updateProductSchema = createProductSchema
  .partial()
  .extend({ status: masterStatusSchema.optional() });

export const createBusinessUnitSchema = z.object({
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(2).max(120),
  colorHex: hexColorSchema.default('#0F766E'),
  priorityRank: z.number().int().min(1).max(9999).default(100),
  defaultCashAccountId: z.string().uuid().nullable().optional(),
  isDefault: z.boolean().default(false),
});

export const updateBusinessUnitSchema = createBusinessUnitSchema
  .partial()
  .extend({ status: masterStatusSchema.optional() });

export type OnboardOrganizationInput = z.infer<typeof onboardOrganizationSchema>;
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;
export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;
export type UpdateSupplierInput = z.infer<typeof updateSupplierSchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type CreateBusinessUnitInput = z.infer<typeof createBusinessUnitSchema>;
export type UpdateBusinessUnitInput = z.infer<typeof updateBusinessUnitSchema>;
