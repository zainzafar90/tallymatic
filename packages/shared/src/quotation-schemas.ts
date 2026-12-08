import { z } from 'zod';
import { PAYMENT_MODES } from './enums.js';
import { decimalMoneySchema, isoDateSchema, minQtySchema, positiveMoneySchema } from './schemas.js';

export const quotationEditLineSchema = z.object({
  productId: z.string().uuid(),
  businessUnitId: z.string().uuid().optional(),
  qty: minQtySchema,
  unitPriceMajor: decimalMoneySchema.optional(),
  discountPct: z.number().min(0).max(100).default(0),
  taxRatePct: z.number().min(0).max(100).default(0),
});

export const updateQuotationSchema = z.object({
  expectedVersion: z.number().int().positive(),
  customerId: z.string().uuid(),
  salespersonId: z.string().uuid().nullable().optional(),
  docDate: isoDateSchema,
  dueDate: isoDateSchema.nullable().optional(),
  reference: z.string().trim().max(120).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  lines: z.array(quotationEditLineSchema).min(1).max(50),
});

export const approveQuotationSchema = z.object({
  expectedVersion: z.number().int().positive().optional(),
  invoiceDate: isoDateSchema.optional(),
  dueDate: isoDateSchema.optional(),
  overrideCreditLimit: z.boolean().default(false),
  inlineReceipt: z
    .object({
      amountMajor: positiveMoneySchema,
      paymentMode: z.enum(PAYMENT_MODES).default('cash'),
      bankAccountCode: z.string().min(2).max(24).optional(),
      reference: z.string().max(120).optional(),
    })
    .optional(),
});

export const switchActiveOrganizationSchema = z.object({
  organizationId: z.string().uuid(),
});

export type UpdateQuotationInput = z.infer<typeof updateQuotationSchema>;
export type ApproveQuotationInput = z.infer<typeof approveQuotationSchema>;
export type SwitchActiveOrganizationInput = z.infer<typeof switchActiveOrganizationSchema>;
