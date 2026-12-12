import { z } from 'zod';
import { WAREHOUSE_TYPES } from './enums.js';
import { decimalMoneySchema, isoDateSchema, minorStringSchema, minQtySchema } from './schemas.js';

export const createWarehouseSchema = z.object({
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(160),
  warehouseType: z.enum(WAREHOUSE_TYPES).default('standard'),
});

export const createStockTransferSchema = z.object({
  transferDate: isoDateSchema,
  fromWarehouseId: z.string().uuid(),
  toWarehouseId: z.string().uuid(),
  productId: z.string().uuid(),
  qty: minQtySchema,
  uomId: z.string().uuid().optional(),
  lotId: z.string().uuid().optional(),
  serialNumber: z.string().trim().min(1).max(120).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const createUomSchema = z.object({
  code: z.string().trim().min(1).max(24),
  name: z.string().trim().min(2).max(80),
});

export const upsertProductUomSchema = z.object({
  uomId: z.string().uuid(),
  conversionFactor: z.number().finite().min(0.0001).max(1_000_000),
  salePriceMajor: decimalMoneySchema.optional(),
  salePriceMinor: minorStringSchema.optional(),
});

export type CreateWarehouseInput = z.infer<typeof createWarehouseSchema>;
export type CreateStockTransferInput = z.infer<typeof createStockTransferSchema>;
export type CreateUomInput = z.infer<typeof createUomSchema>;
export type UpsertProductUomInput = z.infer<typeof upsertProductUomSchema>;
