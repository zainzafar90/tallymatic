import { z } from 'zod';
import { decimalMoneySchema, isoDateSchema, minorStringSchema, positiveMoneySchema } from './schemas.js';

export const createFixedAssetSchema = z
  .object({
    assetCode: z.string().trim().min(2).max(40),
    name: z.string().trim().min(2).max(200),
    category: z.string().trim().min(2).max(64).default('Equipment'),
    branchId: z.string().uuid().optional(),
    acquisitionDate: isoDateSchema,
    costMajor: positiveMoneySchema.optional(),
    costMinor: minorStringSchema.optional(),
    salvageMajor: decimalMoneySchema.optional(),
    salvageMinor: minorStringSchema.optional(),
    openingAccumulatedDepMajor: decimalMoneySchema.optional(),
    openingAccumulatedDepMinor: minorStringSchema.optional(),
    usefulLifeMonths: z.number().int().min(1).max(600),
    depreciationMethod: z.enum(['slm', 'wdv']).default('slm'),
    depreciationStartPolicy: z.enum(['full_month', 'pro_rata']).default('full_month'),
    wdvRatePct: z.number().min(0).max(100).default(0),
    assetAccountCode: z.string().min(1).optional(),
    depreciationExpenseAccountCode: z.string().min(1).optional(),
    accumulatedDepAccountCode: z.string().min(1).optional(),
    fundingAccountCode: z.string().min(1).optional(),
    capitalizeInLedger: z.boolean().default(true),
    businessUnitId: z.string().uuid().optional(),
    projectId: z.string().uuid().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.depreciationMethod === 'wdv' && data.wdvRatePct <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['wdvRatePct'],
        message: 'WDV depreciation requires wdvRatePct > 0',
      });
    }
  });

export const runDepreciationSchema = z.object({
  periodYm: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected YYYY-MM period'),
  runDate: isoDateSchema,
  fixedAssetId: z.string().uuid().optional(),
});

export const disposeFixedAssetSchema = z.object({
  disposalDate: isoDateSchema,
  proceedsMajor: decimalMoneySchema.optional(),
  proceedsMinor: minorStringSchema.optional(),
  proceedsAccountCode: z.string().min(1).optional(),
  notes: z.string().trim().max(500).optional(),
});

export type CreateFixedAssetInput = z.infer<typeof createFixedAssetSchema>;
export type RunDepreciationInput = z.infer<typeof runDepreciationSchema>;
export type DisposeFixedAssetInput = z.infer<typeof disposeFixedAssetSchema>;
