import { z } from 'zod';
import { decimalMoneySchema, isoDateSchema, minorStringSchema } from './schemas.js';

export const previewSalesInvoiceSchema = z.object({
  customerId: z.string().min(1),
  priceListId: z.string().uuid().nullable().optional(),
  invoiceDate: isoDateSchema.optional(),
  inlineReceiptAmountMajor: decimalMoneySchema.optional(),
  lines: z
    .array(
      z.object({
        productId: z.string().min(1),
        businessUnitId: z.string().min(1).optional(),
        lotId: z.string().optional(),
        serialNumber: z.string().trim().min(1).max(120).optional(),
        qty: z.number().positive(),
        unitPriceMajor: decimalMoneySchema.optional(),
        unitPriceMinor: minorStringSchema.optional(),
        discountPct: z.number().min(0).max(100).optional(),
        taxRatePct: z.number().min(0).max(100).default(0),
      })
    )
    .min(1),
});

export const createCategorySchema = z.object({
  name: z.string().trim().min(2).max(160),
  parentId: z.string().uuid().nullable().optional(),
});

export const updateCategorySchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  parentId: z.string().uuid().nullable().optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

export const splitFlatCategoriesSchema = z.object({
  items: z
    .array(
      z.object({
        categoryId: z.string().uuid(),
        segments: z.array(z.string().trim().min(2).max(160)).min(2).max(6),
      })
    )
    .min(1)
    .max(200),
});

export const createBranchSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,8}$/, 'Branch code must be 2-8 uppercase letters or digits'),
  name: z.string().trim().min(2).max(160),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().max(500).optional(),
  isDefault: z.boolean().default(false),
});

export const updateBranchSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().max(500).optional(),
  isDefault: z.boolean().optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

export const updateWarehouseSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  isDefault: z.boolean().optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

export const updateTaxRateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  ratePct: z.number().min(0).max(100).optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

export const createChequeBookSchema = z
  .object({
    bankAccountCode: z.string().trim().min(3).max(32),
    bookNumber: z.string().trim().min(1).max(64),
    prefix: z.string().trim().max(24).default(''),
    startNumber: z.number().int().positive(),
    endNumber: z.number().int().positive(),
    lowLeafAlert: z.number().int().min(1).max(500).default(5),
  })
  .refine((v) => v.endNumber >= v.startNumber, {
    message: 'endNumber must be greater than or equal to startNumber',
    path: ['endNumber'],
  });

export const updateEmployeeSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.string().trim().email().nullable().optional(),
  commissionRatePct: z.number().min(0).max(100).optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

export type PreviewSalesInvoiceInput = z.infer<typeof previewSalesInvoiceSchema>;
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type SplitFlatCategoriesInput = z.infer<typeof splitFlatCategoriesSchema>;
export type CreateBranchInput = z.infer<typeof createBranchSchema>;
export type UpdateBranchInput = z.infer<typeof updateBranchSchema>;
export type UpdateWarehouseInput = z.infer<typeof updateWarehouseSchema>;
export type UpdateTaxRateInput = z.infer<typeof updateTaxRateSchema>;
export type CreateChequeBookInput = z.infer<typeof createChequeBookSchema>;
export type UpdateEmployeeInput = z.infer<typeof updateEmployeeSchema>;
