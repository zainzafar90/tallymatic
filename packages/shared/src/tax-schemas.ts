import { z } from 'zod';
import { isoDateSchema, minorStringSchema, positiveMoneySchema } from './schemas.js';

export const TAX_TYPES = ['GST', 'ADT', 'FED', 'WHT'] as const;

export const createTaxRateSchema = z.object({
  taxType: z.enum(TAX_TYPES),
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(120),
  ratePct: z.number().min(0).max(100),
  additionalRatePct: z.number().min(0).max(100).default(0),
  appliesToNonFiler: z.boolean().default(false),
  regionCode: z.string().trim().max(16).optional(),
  printLabel: z.string().trim().max(80).optional(),
});

export const remitWhtPaymentSchema = z.object({
  paymentDate: isoDateSchema,
  bankAccountCode: z.string().min(1),
  amountMajor: positiveMoneySchema.optional(),
  amountMinor: minorStringSchema.optional(),
  taxPeriod: z.string().trim().min(4).max(24),
  cprNumber: z.string().trim().min(2).max(64),
  businessUnitId: z.string().uuid().optional(),
  notes: z.string().trim().max(500).optional(),
});

export const enqueueFiscalOutboxSchema = z.object({
  invoiceId: z.string().uuid(),
});

export const irisAnnexQuerySchema = z.object({
  fromDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
  format: z.enum(['json', 'csv']).default('json'),
});

export type CreateTaxRateInput = z.infer<typeof createTaxRateSchema>;
export type RemitWhtPaymentInput = z.infer<typeof remitWhtPaymentSchema>;
export type EnqueueFiscalOutboxInput = z.infer<typeof enqueueFiscalOutboxSchema>;
export type IrisAnnexQueryInput = z.infer<typeof irisAnnexQuerySchema>;
