import { z } from 'zod';
import { isoDateSchema, positiveMoneySchema } from './schemas.js';

export const voidDocumentSchema = z.object({
  voidDate: isoDateSchema.optional(),
  reason: z.string().trim().min(3, 'Enter a reason (min 3 characters)').max(300),
});
export type VoidDocumentInput = z.infer<typeof voidDocumentSchema>;

export const refundSalesReceiptSchema = z.object({
  refundDate: isoDateSchema,
  amountMajor: positiveMoneySchema,
  bankAccountCode: z.string().trim().min(2).max(20).optional(),
  reason: z.string().trim().min(3, 'Enter a refund reason').max(300),
});
export type RefundSalesReceiptInput = z.infer<typeof refundSalesReceiptSchema>;
