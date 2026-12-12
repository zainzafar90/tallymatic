import { z } from 'zod';
import { exchangeRateInputSchema } from './fx-rate.js';
import { currencyCodeSchema } from './fx-schemas.js';
import { decimalMoneySchema, isoDateSchema, minQtySchema, minorStringSchema, positiveMoneySchema } from './schemas.js';

export const createBomSchema = z.object({
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(180),
  finishedProductId: z.string().uuid(),
  yieldQtyBase: minQtySchema.default(1),
  laborCostMajor: decimalMoneySchema.optional(),
  laborCostMinor: minorStringSchema.optional(),
  overheadCostMajor: decimalMoneySchema.optional(),
  overheadCostMinor: minorStringSchema.optional(),
  expectedWastagePct: z.number().min(0).max(99).default(0),
  components: z
    .array(
      z.object({
        productId: z.string().uuid(),
        qtyPerBatch: minQtySchema,
        subBomId: z.string().uuid().optional(),
        wastagePct: z.number().min(0).max(99).default(0),
      })
    )
    .min(1),
});

const isStockQuantity = (qty: number) => Number(qty.toFixed(4)) === qty && Number.isSafeInteger(Math.round(qty * 10000));

export const runAssemblyJobSchema = z.object({
  bomId: z.string().uuid(),
  jobDate: isoDateSchema,
  qtyProduced: minQtySchema.refine(isStockQuantity),
  actualWastageQty: z.number().min(0).refine(isStockQuantity).default(0),
  warehouseId: z.string().uuid().optional(),
  businessUnitId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  laborCostMajorOverride: decimalMoneySchema.optional(),
  overheadCostMajorOverride: decimalMoneySchema.optional(),
  lotCode: z.string().trim().min(1).max(80).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const postLandedCostSchema = z.object({
  date: isoDateSchema,
  reference: z.string().trim().min(2).max(64),
  shipmentRef: z.string().trim().max(64).optional(),
  allocationMethod: z.enum(['by_value', 'by_qty', 'exact']).default('by_value'),
  totalChargesMajor: positiveMoneySchema.optional(),
  totalChargesMinor: minorStringSchema.optional(),
  targetCostLayerIds: z.array(z.string().uuid()).min(1),
  exactChargesByLayerMajor: z.record(z.string().uuid(), decimalMoneySchema).optional(),
  creditAccountCode: z.string().min(1).optional(),
  supplierId: z.string().uuid().optional(),
  lcId: z.string().uuid().optional(),
  chargesBreakdown: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const openLcSchema = z.object({
  lcNumber: z.string().trim().min(2).max(64),
  supplierId: z.string().uuid(),
  currencyCode: currencyCodeSchema.default('USD'),
  amountMajor: positiveMoneySchema.optional(),
  amountMinor: minorStringSchema.optional(),
  exchangeRate: exchangeRateInputSchema,
  marginDepositMajor: decimalMoneySchema.optional(),
  bankChargesMajor: decimalMoneySchema.optional(),
  bankAccountCode: z.string().min(1).optional(),
  businessUnitId: z.string().uuid().optional(),
  linkedBillId: z.string().uuid().optional(),
  shipmentRef: z.string().trim().max(64).optional(),
  openDate: isoDateSchema,
  maturityDate: isoDateSchema,
  notes: z.string().trim().max(500).optional(),
});

export const fundLcMarginSchema = z.object({
  date: isoDateSchema,
  marginDepositMajor: positiveMoneySchema,
  bankChargesMajor: decimalMoneySchema.optional(),
  bankAccountCode: z.string().min(1).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const utilizeLcSchema = z.object({
  date: isoDateSchema,
  linkedBillId: z.string().uuid().optional(),
  notes: z.string().trim().max(500).optional(),
});

export const settleLcSchema = z.object({
  settledDate: isoDateSchema,
  settlementRate: exchangeRateInputSchema,
  bankChargesMajor: decimalMoneySchema.optional(),
  bankAccountCode: z.string().min(1).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const cancelLcSchema = z.object({
  cancelDate: isoDateSchema,
  bankAccountCode: z.string().min(1).optional(),
  reason: z.string().trim().min(2).max(300),
});

export type CreateBomInput = z.infer<typeof createBomSchema>;
export type RunAssemblyJobInput = z.infer<typeof runAssemblyJobSchema>;
export type PostLandedCostInput = z.infer<typeof postLandedCostSchema>;
export type OpenLcInput = z.infer<typeof openLcSchema>;
export type FundLcMarginInput = z.infer<typeof fundLcMarginSchema>;
export type UtilizeLcInput = z.infer<typeof utilizeLcSchema>;
export type SettleLcInput = z.infer<typeof settleLcSchema>;
export type CancelLcInput = z.infer<typeof cancelLcSchema>;
