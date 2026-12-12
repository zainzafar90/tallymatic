import { z } from 'zod';
import {
  ACCOUNTING_BASES,
  CUSTOMER_CLAIM_RESOLUTIONS,
  LATE_CLAIM_SURPLUS_MODES,
  PAYMENT_MODES,
  TRANCHE_ALLOCATION_MODES,
  WARRANTY_CAP_POLICIES,
} from './enums.js';

const MAX_SAFE_JSON_MONEY = 90_000_000_000_000;

function isValidCalendarDate(val: string): boolean {
  const [yStr, mStr, dStr] = val.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(Date.UTC(y, m - 1, d));

  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD date')
  .refine(isValidCalendarDate, 'Invalid calendar date');

export const minQtySchema = z.number().finite().min(0.0001, 'Quantity must be at least 0.0001');

export const decimalMoneySchema = z.union([
  z.string().regex(/^\d+(\.\d{1,4})?$/, 'Expected non-negative decimal string'),
  z.number().finite().nonnegative().max(MAX_SAFE_JSON_MONEY, 'Pass exact decimal string for large amounts'),
]);

export const positiveMoneySchema = z.union([
  z
    .string()
    .regex(/^\d+(\.\d{1,4})?$/, 'Expected positive decimal string')
    .refine((v) => Number(v) > 0, 'Amount must be strictly positive'),
  z.number().finite().positive().max(MAX_SAFE_JSON_MONEY, 'Pass exact decimal string for large amounts'),
]);

export const minorStringSchema = z.string().regex(/^\d+$/, 'Expected non-negative integer minor units');

const inlineReceiptSchema = z.object({
  amountMajor: positiveMoneySchema,
  paymentMode: z.enum(PAYMENT_MODES).default('cash'),
  bankAccountCode: z.string().min(1).optional(),
  reference: z.string().max(120).optional(),
  notes: z.string().max(500).optional(),
});

export const createCombinedInvoiceSchema = z
  .object({
    customerId: z.string().min(1),
    branchId: z.string().uuid().optional(),
    invoiceDate: isoDateSchema,
    dueDate: isoDateSchema.optional(),
    reference: z.string().max(120).optional(),
    notes: z.string().max(1000).optional(),
    priceListId: z.string().uuid().nullable().optional(),
    expectedTotalMinor: minorStringSchema.optional(),
    salespersonId: z.string().optional(),
    overrideCreditLimit: z.boolean().default(false),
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
          customerWarrantyDaysOverride: z.number().int().min(0).optional(),
        })
      )
      .min(1),
    inlineReceipt: inlineReceiptSchema.optional(),
    inlineReceipts: z.array(inlineReceiptSchema.refine(row => row.paymentMode === 'cash' || Boolean(row.bankAccountCode?.trim()), {
      message: 'A non-cash receipt requires a bank account',
      path: ['bankAccountCode'],
    })).min(1).max(25).optional(),
  })
  .refine((v) => !(v.inlineReceipt && v.inlineReceipts), {
    message: 'Choose a single receipt or a list of receipts',
    path: ['inlineReceipts'],
  })
  .refine((v) => !v.dueDate || v.dueDate >= v.invoiceDate, {
    message: 'dueDate must be on or after invoiceDate',
    path: ['dueDate'],
  });

export const recordTranchePaymentSchema = z.object({
  customerId: z.string().min(1),
  invoiceId: z.string().optional(),
  invoiceAllocations: z
    .array(
      z.object({
        invoiceId: z.string().uuid(),
        amountMajor: positiveMoneySchema,
      })
    )
    .optional(),
  paymentDate: isoDateSchema,
  amountMajor: positiveMoneySchema.optional(),
  amountMinor: minorStringSchema.optional(),
  whtMajor: decimalMoneySchema.optional(),
  whtMinor: minorStringSchema.optional(),
  paymentMode: z.enum(PAYMENT_MODES).default('cash'),
  bankAccountCode: z.string().min(1).optional(),
  allocationMode: z.enum(TRANCHE_ALLOCATION_MODES).default('pro_rata'),
  manualSplits: z
    .array(
      z.object({
        businessUnitId: z.string().min(1),
        amountMajor: decimalMoneySchema.optional(),
        amountMinor: minorStringSchema.optional(),
      })
    )
    .optional(),
  reference: z.string().max(120).optional(),
  notes: z.string().max(500).optional(),
  holdAsAdvance: z.boolean().optional(),
});

export const allocateReceiptAdvanceSchema = z.object({
  allocationDate: isoDateSchema,
  allocationMode: z.enum(['pro_rata', 'priority_waterfall']).default('pro_rata'),
  invoiceAllocations: z
    .array(z.object({ invoiceId: z.string().uuid(), amountMajor: positiveMoneySchema }))
    .optional(),
});

export const offsetSalesCreditSchema = z.object({
  offsetDate: isoDateSchema,
  targetInvoiceId: z.string().uuid(),
  amountMajor: positiveMoneySchema.optional(),
});

export const logWarrantyClaimSchema = z.object({
  customerId: z.string().min(1),
  invoiceId: z.string().min(1),
  invoiceLineId: z.string().min(1),
  claimDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  qty: z.number().positive().default(1),
  resolution: z.enum(CUSTOMER_CLAIM_RESOLUTIONS),
  approvedAmountMajor: decimalMoneySchema.optional(),
  approvedAmountMinor: minorStringSchema.optional(),
  surplusMode: z.enum(LATE_CLAIM_SURPLUS_MODES).default('cross_offset_with_clearing'),
  replacementLotId: z.string().optional(),
  managerOverrideExpired: z.boolean().default(false),
  reason: z.string().min(2).max(500),
  notes: z.string().max(500).optional(),
});

export const settleSupplierRmaSchema = z.object({
  claimId: z.string().min(1),
  settledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  outcome: z.enum(['supplier_replacement', 'supplier_credit', 'written_off']),
  replacementSerial: z.string().trim().min(1).max(120).optional(),
  supplierId: z.string().uuid().optional(),
  notes: z.string().max(500).optional(),
});

export const settleQuarantineLotSchema = z.object({
  lotId: z.string().uuid(),
  settledDate: isoDateSchema,
  outcome: z.enum(['supplier_replacement', 'supplier_credit', 'written_off']),
  replacementSerial: z.string().trim().min(1).max(120).optional(),
  supplierId: z.string().uuid().optional(),
  businessUnitId: z.string().uuid().optional(),
  qty: minQtySchema.optional(),
  notes: z.string().max(500).optional(),
});

export const stockAdjustmentSchema = z.object({
  direction: z.enum(['in', 'out']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  productId: z.string().min(1),
  warehouseId: z.string().uuid().optional(),
  qty: z.number().positive(),
  unitCostMajor: decimalMoneySchema.optional(),
  unitCostMinor: minorStringSchema.optional(),
  lotCode: z.string().optional(),
  serialNumber: z.string().trim().min(1).max(120).optional(),
  shelfExpiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  supplierWarrantyDays: z.number().int().min(0).optional(),
  offsetAccountCode: z.string().min(1).optional(),
  reference: z.string().max(120).optional(),
});

export const reportQuerySchema = z.object({
  basis: z.enum(ACCOUNTING_BASES).default('accrual'),
  fromDate: z.string().optional(),
  toDate: z.string().optional(),
  businessUnitId: z.string().optional(),
});

export const createLotPolicySchema = z.object({
  warrantyCapPolicy: z.enum(WARRANTY_CAP_POLICIES),
  defaultCustomerWarrantyDays: z.number().int().min(0).nullable(),
  defaultSupplierWarrantyDays: z.number().int().min(0).nullable(),
  supplierWarrantyBufferDays: z.number().int().min(0).default(0),
});

export type CreateCombinedInvoiceInput = z.infer<typeof createCombinedInvoiceSchema>;
export type RecordTranchePaymentInput = z.infer<typeof recordTranchePaymentSchema>;
export type LogWarrantyClaimInput = z.infer<typeof logWarrantyClaimSchema>;
export type SettleSupplierRmaInput = z.infer<typeof settleSupplierRmaSchema>;
export type SettleQuarantineLotInput = z.infer<typeof settleQuarantineLotSchema>;
export type StockAdjustmentInput = z.infer<typeof stockAdjustmentSchema>;
