import { z } from 'zod';
import { PAYMENT_MODES, TRANCHE_ALLOCATION_MODES } from './enums.js';
import { exchangeRateInputSchema } from './fx-rate.js';
import { currencyCodeSchema } from './fx-schemas.js';
import { decimalMoneySchema, isoDateSchema, minorStringSchema, minQtySchema, positiveMoneySchema } from './schemas.js';

export const PURCHASE_REGISTER_OPTIONS = {
  bills: ['VI', 'VC'],
  orders: ['pending_approval', 'rejected', 'approved', 'partially_fulfilled', 'fulfilled', 'voided'],
  payments: ['posted', 'voided'],
} as const;

const purchaseQtySchema = minQtySchema.max(900_000_000_000).refine(qty => Number(qty.toFixed(4)) === qty, {
  message: 'Quantities accept up to four decimal places',
});

const receiptLotFields = {
  lotCode: z.string().trim().min(1).max(80).optional(),
  serialNumber: z.string().trim().min(1).max(120).optional(),
  mfgDate: isoDateSchema.optional(),
  shelfExpiryDate: isoDateSchema.optional(),
  supplierWarrantyDays: z.number().int().min(0).max(3650).optional(),
  supplierWarrantyUntil: isoDateSchema.optional(),
};

export const createGoodsReceiptSchema = z.object({
  sourcePoId: z.string().uuid(),
  supplierId: z.string().uuid(),
  receiptDate: isoDateSchema,
  notes: z.string().trim().max(1000).optional(),
  lines: z.array(z.object({
    orderLineId: z.string().uuid(),
    expectedReceived: z.number().finite().nonnegative(),
    qty: purchaseQtySchema,
    ...receiptLotFields,
  })).min(1).max(500),
});

export type CreateGoodsReceiptInput = z.infer<typeof createGoodsReceiptSchema>;

export const createPurchaseOrderSchema = z.object({
  requestApproval: z.boolean().optional(),
  supplierId: z.string().uuid(),
  orderDate: isoDateSchema,
  expectedDate: isoDateSchema.optional(),
  currencyCode: currencyCodeSchema.optional(),
  exchangeRate: exchangeRateInputSchema.optional(),
  shipmentRef: z.string().trim().max(64).optional(),
  notes: z.string().max(1000).optional(),
  lines: z
    .array(
      z.object({
        productId: z.string().uuid(),
        qty: purchaseQtySchema,
        unitCostMajor: positiveMoneySchema.optional(),
        unitCostMinor: minorStringSchema.optional(),
      })
    )
    .min(1),
});

export const SUPPLIER_BILL_LINE_ROLES = ['expense', 'landed_cost_clearing', 'fixed_asset'] as const;
export type SupplierBillLineRole = (typeof SUPPLIER_BILL_LINE_ROLES)[number];

export const billFixedAssetMetaSchema = z.object({
  assetCode: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(200).optional(),
  category: z.string().trim().min(2).max(64).default('Equipment'),
  branchId: z.string().uuid().optional(),
  salvageMajor: decimalMoneySchema.optional(),
  usefulLifeMonths: z.number().int().min(1).max(600),
  depreciationMethod: z.enum(['slm', 'wdv']).default('slm'),
  depreciationStartPolicy: z.enum(['full_month', 'pro_rata']).default('full_month'),
  wdvRatePct: z.number().min(0).max(100).optional(),
  depreciationExpenseAccountCode: z.string().min(1).optional(),
  accumulatedDepAccountCode: z.string().min(1).optional(),
});

export const supplierBillExpenseLineSchema = z
  .object({
    accountCode: z.string().trim().min(3).max(32).optional(),
    lineRole: z.enum(SUPPLIER_BILL_LINE_ROLES).default('expense'),
    description: z.string().trim().min(1).max(240),
    businessUnitId: z.string().uuid().optional(),
    shipmentRef: z.string().trim().max(64).optional(),
    amountMajor: positiveMoneySchema,
    taxRatePct: z.number().min(0).max(100).default(0),
    assetMeta: billFixedAssetMetaSchema.optional(),
  })
  .refine((v) => v.lineRole === 'landed_cost_clearing' || Boolean(v.accountCode), {
    message: 'Account code is required for expense and fixed asset lines',
  });

export const createSupplierBillSchema = z
  .object({
    supplierId: z.string().uuid(),
    sourcePoId: z.string().uuid().optional(),
    sourceReceiptId: z.string().uuid().optional(),
    allowOverbilling: z.boolean().default(false),
    billDate: isoDateSchema,
    dueDate: isoDateSchema.optional(),
    currencyCode: currencyCodeSchema.optional(),
    exchangeRate: exchangeRateInputSchema.optional(),
    shipmentRef: z.string().trim().max(64).optional(),
    reference: z.string().max(120).optional(),
    notes: z.string().max(1000).optional(),
    lines: z
      .array(
        z.object({
          productId: z.string().uuid(),
          businessUnitId: z.string().uuid().optional(),
          qty: purchaseQtySchema,
          unitCostMajor: positiveMoneySchema.optional(),
          unitCostMinor: minorStringSchema.optional(),
          taxRatePct: z.number().min(0).max(100).default(0),
          receiptLineId: z.string().uuid().optional(),
          expectedBilled: z.number().finite().nonnegative().optional(),
          ...receiptLotFields,
        })
      )
      .default([]),
    expenseLines: z.array(supplierBillExpenseLineSchema).max(50).default([]),
    inlinePayment: z
      .object({
        amountMajor: positiveMoneySchema,
        whtMajor: decimalMoneySchema.optional(),
        exchangeRate: exchangeRateInputSchema.optional(),
        paymentMode: z.enum(PAYMENT_MODES).default('bank_transfer'),
        bankAccountCode: z.string().min(1).optional(),
        reference: z.string().max(120).optional(),
        notes: z.string().max(500).optional(),
      })
      .optional(),
  })
  .refine((v) => v.sourceReceiptId
    ? v.sourcePoId && !v.allowOverbilling && v.lines.length > 0 && v.lines.every(l => l.receiptLineId && l.expectedBilled !== undefined)
    : v.lines.every(l => !l.receiptLineId && l.expectedBilled === undefined), {
    message: 'Bill only selected lines from one Goods Receipt Note against its Purchase Order',
  })
  .refine((v) => v.lines.length + v.expenseLines.length >= 1, {
    message: 'Supplier bill requires at least one product or expense line',
  });

export const recordSupplierPaymentSchema = z.object({
  supplierId: z.string().uuid(),
  billId: z.string().uuid().optional(),
  paymentDate: isoDateSchema,
  currencyCode: currencyCodeSchema.optional(),
  exchangeRate: exchangeRateInputSchema.optional(),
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
  notes: z.string().max(500).optional(),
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
