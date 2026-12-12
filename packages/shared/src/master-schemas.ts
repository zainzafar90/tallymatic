import { z } from 'zod';
import { ONBOARDING_LOCALES, SHOP_TYPES, WARRANTY_CAP_POLICIES } from './enums.js';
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
  locale: z.enum(ONBOARDING_LOCALES).default('en'),
  shopType: z.enum(SHOP_TYPES).default('other'),
});

const customerFieldsShape = {
  customFields: z.array(z.string().trim().max(80)).length(4).optional(),
  accountNumber: z.string().trim().min(2).max(40).optional(),
  businessName: z.string().trim().min(2).max(255),
  contactName: z.string().trim().max(200).optional(),
  email: z.string().trim().email().optional(),
  phone: z.string().trim().max(40).optional(),
  mobile: z.string().trim().max(40).optional(),
  billingAddress: z.string().trim().max(500).optional(),
  termDays: z.number().int().min(0).max(3650),
  creditLimitMajor: decimalMoneySchema.optional(),
  creditLimitMinor: minorStringSchema.optional(),
  defaultDiscountPct: z.number().min(0).max(100),
  ntn: z.string().trim().max(40).optional(),
  stn: z.string().trim().max(40).optional(),
  cnic: z.string().trim().max(40).optional(),
  isTaxFiler: z.boolean(),
  portalEnabled: z.boolean().optional(),
  linkedSupplierId: z.string().uuid().nullable().optional(),
  priceListId: z.string().uuid().nullable().optional(),
};

export const createCustomerSchema = z.object({
  ...customerFieldsShape,
  termDays: customerFieldsShape.termDays.default(0),
  defaultDiscountPct: customerFieldsShape.defaultDiscountPct.default(0),
  isTaxFiler: customerFieldsShape.isTaxFiler.default(true),
});

export const updateCustomerSchema = z.object(customerFieldsShape).partial().extend({
  status: masterStatusSchema.optional(),
});

const supplierFieldsShape = {
  customFields: z.array(z.string().trim().max(80)).length(4).optional(),
  accountNumber: z.string().trim().min(2).max(40).optional(),
  businessName: z.string().trim().min(2).max(255),
  contactName: z.string().trim().max(200).optional(),
  email: z.string().trim().email().optional(),
  phone: z.string().trim().max(40).optional(),
  mobile: z.string().trim().max(40).optional(),
  billingAddress: z.string().trim().max(500).optional(),
  termDays: z.number().int().min(0).max(3650),
  defaultWhtRateCode: z.string().trim().max(24).nullable().optional(),
  defaultSupplierWarrantyDays: z.number().int().min(0).max(3650).nullable().optional(),
  ntn: z.string().trim().max(40).optional(),
  stn: z.string().trim().max(40).optional(),
  isTaxFiler: z.boolean(),
  linkedCustomerId: z.string().uuid().nullable().optional(),
};

export const createSupplierSchema = z.object({
  ...supplierFieldsShape,
  termDays: supplierFieldsShape.termDays.default(0),
  isTaxFiler: supplierFieldsShape.isTaxFiler.default(true),
});

export const updateSupplierSchema = z.object(supplierFieldsShape).partial().extend({
  status: masterStatusSchema.optional(),
});

const productFieldsShape = {
  customFields: z.array(z.string().trim().max(80)).length(4).optional(),
  code: z.string().trim().min(2).max(64).optional(),
  sku: z.string().trim().max(80).optional(),
  barcode: z.string().trim().max(120).optional(),
  hsCode: z.string().trim().max(32).optional(),
  name: z.string().trim().min(2).max(255),
  productType: z.enum(['stock', 'service', 'assembly']),
  categoryId: z.string().uuid().nullable().optional(),
  defaultBusinessUnitId: z.string().uuid().optional(),
  baseUomId: z.string().uuid().optional(),
  salePriceMajor: decimalMoneySchema.optional(),
  salePriceMinor: minorStringSchema.optional(),
  purchaseCostMajor: decimalMoneySchema.optional(),
  purchaseCostMinor: minorStringSchema.optional(),
  lowStockThreshold: z.number().int().min(0),
  preferredSupplierId: z.string().uuid().nullable().optional(),
  trackLots: z.boolean(),
  trackSerials: z.boolean(),
  trackShelfExpiry: z.boolean(),
  defaultShelfLifeDays: z.number().int().min(0).max(3650).nullable().optional(),
  defaultSupplierWarrantyDays: z.number().int().min(0).max(3650).nullable().optional(),
  defaultCustomerWarrantyDays: z.number().int().min(0).max(3650).nullable().optional(),
  warrantyCapPolicy: z.enum(WARRANTY_CAP_POLICIES),
  supplierWarrantyBufferDays: z.number().int().min(0).max(365),
};

export const createProductSchema = z.object({
  ...productFieldsShape,
  productType: productFieldsShape.productType.default('stock'),
  lowStockThreshold: productFieldsShape.lowStockThreshold.default(0),
  trackLots: productFieldsShape.trackLots.default(true),
  trackSerials: productFieldsShape.trackSerials.default(false),
  trackShelfExpiry: productFieldsShape.trackShelfExpiry.default(false),
  warrantyCapPolicy: productFieldsShape.warrantyCapPolicy.default('capped_by_supplier'),
  supplierWarrantyBufferDays: productFieldsShape.supplierWarrantyBufferDays.default(0),
});

export const updateProductSchema = z.object(productFieldsShape).partial().extend({
  status: masterStatusSchema.optional(),
});

const businessUnitFieldsShape = {
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(2).max(120),
  colorHex: hexColorSchema,
  priorityRank: z.number().int().min(1).max(9999),
  defaultCashAccountId: z.string().uuid().nullable().optional(),
  isDefault: z.boolean(),
};

export const createBusinessUnitSchema = z.object({
  ...businessUnitFieldsShape,
  colorHex: businessUnitFieldsShape.colorHex.default('#0F766E'),
  priorityRank: businessUnitFieldsShape.priorityRank.default(100),
  isDefault: businessUnitFieldsShape.isDefault.default(false),
});

export const updateBusinessUnitSchema = z.object(businessUnitFieldsShape).partial().extend({
  status: masterStatusSchema.optional(),
});

export type OnboardOrganizationInput = z.infer<typeof onboardOrganizationSchema>;
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;
export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;
export type UpdateSupplierInput = z.infer<typeof updateSupplierSchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type CreateBusinessUnitInput = z.infer<typeof createBusinessUnitSchema>;
export type UpdateBusinessUnitInput = z.infer<typeof updateBusinessUnitSchema>;
