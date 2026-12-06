import { z } from 'zod';
import {
  ACCOUNTING_BASES,
  CLAIM_RESOLUTIONS,
  LATE_CLAIM_SURPLUS_MODES,
  PAYMENT_MODES,
  TRANCHE_ALLOCATION_MODES,
  WARRANTY_CAP_POLICIES,
} from './enums.js';

export const createCombinedInvoiceSchema = z.object({
  customerId: z.string().min(1),
  branchId: z.string().default('branch-main'),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reference: z.string().max(120).optional(),
  notes: z.string().max(1000).optional(),
  salespersonId: z.string().optional(),
  lines: z
    .array(
      z.object({
        productId: z.string().min(1),
        businessUnitId: z.string().min(1).optional(),
        lotId: z.string().optional(),
        serialNumber: z.string().optional(),
        qty: z.number().positive(),
        unitPriceMajor: z.number().nonnegative(),
        discountPct: z.number().min(0).max(100).optional(),
        taxRatePct: z.number().min(0).max(100).default(0),
        customerWarrantyDaysOverride: z.number().int().min(0).optional(),
      })
    )
    .min(1),
});

export const recordTranchePaymentSchema = z.object({
  customerId: z.string().min(1),
  invoiceId: z.string().optional(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amountMajor: z.number().positive(),
  whtMajor: z.number().nonnegative().default(0),
  paymentMode: z.enum(PAYMENT_MODES).default('cash'),
  bankAccountCode: z.string().default('230901'),
  allocationMode: z.enum(TRANCHE_ALLOCATION_MODES).default('pro_rata'),
  manualSplits: z
    .array(
      z.object({
        businessUnitId: z.string().min(1),
        amountMajor: z.number().nonnegative(),
      })
    )
    .optional(),
  reference: z.string().max(120).optional(),
  notes: z.string().max(500).optional(),
});

export const logWarrantyClaimSchema = z.object({
  customerId: z.string().min(1),
  invoiceId: z.string().min(1),
  invoiceLineId: z.string().min(1),
  claimDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  qty: z.number().positive().default(1),
  resolution: z.enum(CLAIM_RESOLUTIONS),
  approvedAmountMajor: z.number().nonnegative().optional(),
  surplusMode: z.enum(LATE_CLAIM_SURPLUS_MODES).default('cross_offset_with_clearing'),
  replacementLotId: z.string().optional(),
  managerOverrideExpired: z.boolean().default(false),
  reason: z.string().min(2).max(500),
});

export const settleSupplierRmaSchema = z.object({
  claimId: z.string().min(1),
  settledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  outcome: z.enum(['supplier_replacement', 'supplier_credit', 'written_off']),
  notes: z.string().max(500).optional(),
});

export const stockAdjustmentSchema = z.object({
  direction: z.enum(['in', 'out']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  productId: z.string().min(1),
  qty: z.number().positive(),
  unitCostMajor: z.number().nonnegative().optional(),
  lotCode: z.string().optional(),
  shelfExpiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  supplierWarrantyDays: z.number().int().min(0).optional(),
  offsetAccountCode: z.string().default('510201'),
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
export type StockAdjustmentInput = z.infer<typeof stockAdjustmentSchema>;
