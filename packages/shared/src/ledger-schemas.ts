import { z } from 'zod';
import { decimalMoneySchema, isoDateSchema, minorStringSchema, minQtySchema, positiveMoneySchema } from './schemas.js';

export const createManualJournalSchema = z.object({
  entryDate: isoDateSchema,
  reference: z.string().trim().max(120).optional(),
  memo: z.string().trim().min(2).max(500),
  lines: z
    .array(
      z.object({
        accountCode: z.string().min(1),
        description: z.string().trim().max(300).optional(),
        debitMajor: decimalMoneySchema.optional(),
        debitMinor: minorStringSchema.optional(),
        creditMajor: decimalMoneySchema.optional(),
        creditMinor: minorStringSchema.optional(),
        businessUnitId: z.string().uuid().optional(),
        projectId: z.string().uuid().optional(),
      })
    )
    .min(2),
});

export const reverseJournalSchema = z.object({
  reversalDate: isoDateSchema,
  reason: z.string().trim().min(2).max(500),
});

export const createSalesOrderSchema = z.object({
  requestApproval: z.boolean().optional(),
  customerId: z.string().uuid(),
  docDate: isoDateSchema,
  dueDate: isoDateSchema.optional(),
  notes: z.string().trim().max(1000).optional(),
  lines: z
    .array(
      z.object({
        productId: z.string().uuid(),
        qty: minQtySchema,
        unitPriceMajor: positiveMoneySchema.optional(),
        unitPriceMinor: minorStringSchema.optional(),
      })
    )
    .min(1),
});

export type CreateManualJournalInput = z.infer<typeof createManualJournalSchema>;
export type ReverseJournalInput = z.infer<typeof reverseJournalSchema>;
export type CreateSalesOrderInput = z.infer<typeof createSalesOrderSchema>;
