import { z } from 'zod';
import { isoDateSchema } from './schemas.js';

export const receiptRowsSchema = z.object({
  paymentDate: isoDateSchema,
  allowAdvance: z.boolean(),
  rows: z.array(z.object({
    customerId: z.string().uuid(),
    amountMajor: z.string().trim().regex(/^\d{1,12}(\.\d{1,2})?$/).refine(value => /[1-9]/.test(value)),
    bankAccountCode: z.string().trim().min(1).max(32).optional(),
    reference: z.string().trim().max(120).optional(),
  }).strict()).min(1).max(50),
}).strict();

export type ReceiptRowsInput = z.infer<typeof receiptRowsSchema>;

const minorAmount = z.string().regex(/^\d+$/);

export const postedReceiptRowsSchema = z.object({
  batchId: z.string().uuid(),
  totalMinor: minorAmount,
  receipts: z.array(z.object({
    rowNo: z.number().int().positive(),
    receiptId: z.string().uuid(),
    voucherNo: z.string().min(1),
    customerId: z.string().uuid(),
    amountMinor: minorAmount,
    advanceMinor: minorAmount,
  })).min(1).max(50),
});

export type PostedReceiptRows = z.infer<typeof postedReceiptRowsSchema>;
