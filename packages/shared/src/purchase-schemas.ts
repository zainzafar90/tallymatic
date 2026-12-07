import { z } from 'zod';
import { PAYMENT_MODES, TRANCHE_ALLOCATION_MODES } from './enums.js';
import { decimalMoneySchema, isoDateSchema, minorStringSchema, minQtySchema, positiveMoneySchema } from './schemas.js';

export const createPurchaseOrderSchema = z.object({
  supplierId: z.string().uuid(),
  orderDate: isoDateSchema,
  expectedDate: isoDateSchema.optional(),
  notes: z.string().max(1000).optional(),
  lines: z
    .array(
      z.object({
        productId: z.string().uuid(),
        qty: minQtySchema,
        unitCostMajor: positiveMoneySchema.optional(),
        unitCostMinor: minorStringSchema.optional(),
      })
    )
    .min(1),
});

export const supplierBillExpenseLineSchema = z.object({
  accountCode: z.string().trim().min(3).max(32),
  description: z.string().trim().min(1).max(240),
  businessUnitId: z.string().uuid().optional(),
  amountMajor: positiveMoneySchema,
  taxRatePct: z.number().min(0).max(100).default(0),
});

export const createSupplierBillSchema = z
  .object({
    supplierId: z.string().uuid(),
    sourcePoId: z.string().uuid().optional(),
    allowOverbilling: z.boolean().default(false),
    billDate: isoDateSchema,
    dueDate: isoDateSchema.optional(),
    reference: z.string().max(120).optional(),
    lines: z
      .array(
        z.object({
          productId: z.string().uuid(),
          businessUnitId: z.string().uuid().optional(),
          qty: minQtySchema,
          unitCostMajor: positiveMoneySchema.optional(),
          unitCostMinor: minorStringSchema.optional(),
          taxRatePct: z.number().min(0).max(100).default(0),
          lotCode: z.string().trim().max(80).optional(),
          mfgDate: isoDateSchema.optional(),
          shelfExpiryDate: isoDateSchema.optional(),
          supplierWarrantyDays: z.number().int().min(0).max(3650).optional(),
          supplierWarrantyUntil: isoDateSchema.optional(),
        })
      )
      .default([]),
    expenseLines: z.array(supplierBillExpenseLineSchema).max(50).default([]),
    inlinePayment: z
      .object({
        amountMajor: positiveMoneySchema,
        whtMajor: decimalMoneySchema.optional(),
        paymentMode: z.enum(PAYMENT_MODES).default('bank_transfer'),
        bankAccountCode: z.string().min(1).optional(),
        reference: z.string().max(120).optional(),
      })
      .optional(),
  })
  .refine((v) => v.lines.length + v.expenseLines.length >= 1, {
    message: 'Supplier bill requires at least one product or expense line',
  });

export const recordSupplierPaymentSchema = z.object({
  supplierId: z.string().uuid(),
  billId: z.string().uuid().optional(),
  paymentDate: isoDateSchema,
  amountMajor: positiveMoneySchema.optional(),
  amountMinor: minorStringSchema.optional(),
  whtMajor: decimalMoneySchema.optional(),
  whtMinor: minorStringSchema.optional(),
  whtRateCode: z.string().trim().max(24).optional(),
  paymentMode: z.enum(PAYMENT_MODES).default('bank_transfer'),
  bankAccountCode: z.string().min(1).optional(),
  allocationMode: z.enum(TRANCHE_ALLOCATION_MODES).default('pro_rata'),
  manualSplits: z
    .array(
      z.object({
        businessUnitId: z.string().uuid(),
        amountMajor: decimalMoneySchema.optional(),
        amountMinor: minorStringSchema.optional(),
      })
    )
    .optional(),
  reference: z.string().max(120).optional(),
});

export const createSupplierCreditSchema = z.object({
  supplierId: z.string().uuid(),
  billId: z.string().uuid().optional(),
  creditDate: isoDateSchema,
  productId: z.string().uuid(),
  businessUnitId: z.string().uuid().optional(),
  lotId: z.string().uuid().optional(),
  qty: minQtySchema,
  taxRatePct: z.number().min(0).max(100).default(0),
  reason: z.string().trim().min(2).max(500),
});

export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;
export type CreateSupplierBillInput = z.infer<typeof createSupplierBillSchema>;
export type RecordSupplierPaymentInput = z.infer<typeof recordSupplierPaymentSchema>;
export type CreateSupplierCreditInput = z.infer<typeof createSupplierCreditSchema>;
