import { z } from 'zod';
import { TRANCHE_ALLOCATION_MODES } from './enums.js';
import { exchangeRateInputSchema } from './fx-rate.js';
import { isoDateSchema, minorStringSchema, positiveMoneySchema } from './schemas.js';

export const createPdcSchema = z.object({
  direction: z.enum(['PDCR', 'PDCP']),
  partyId: z.string().uuid(),
  bankAccountCode: z.string().min(1),
  issuingBankName: z.string().trim().min(2).max(120),
  chequeNumber: z.string().trim().min(2).max(64),
  chequeDate: isoDateSchema,
  depositDate: isoDateSchema,
  amountMajor: positiveMoneySchema.optional(),
  amountMinor: minorStringSchema.optional(),
});

export const transitionPdcSchema = z.object({
  event: z.enum(['PRESENT', 'CLEAR', 'BOUNCE', 'STOP', 'VOID']),
  actionDate: isoDateSchema.optional(),
  allocationMode: z.enum(TRANCHE_ALLOCATION_MODES).default('pro_rata'),
});

export const postBankTransferSchema = z.object({
  transferDate: isoDateSchema,
  fromAccountCode: z.string().min(1),
  toAccountCode: z.string().min(1),
  amountMajor: positiveMoneySchema.optional(),
  amountMinor: minorStringSchema.optional(),
  exchangeRate: exchangeRateInputSchema.optional(),
  businessUnitId: z.string().uuid().optional(),
  reference: z.string().trim().max(120).optional(),
  memo: z.string().trim().max(500).optional(),
});

export const postCashVoucherSchema = z.object({
  docType: z.enum(['EP', 'ER']),
  voucherDate: isoDateSchema,
  bankAccountCode: z.string().min(1),
  offsetAccountCode: z.string().min(1),
  amountMajor: positiveMoneySchema.optional(),
  amountMinor: minorStringSchema.optional(),
  businessUnitId: z.string().uuid().optional(),
  reference: z.string().trim().max(120).optional(),
  memo: z.string().trim().min(2).max(500),
});

export const postContraPaymentSchema = z.object({
  contraDate: isoDateSchema,
  customerId: z.string().uuid(),
  supplierId: z.string().uuid(),
  invoiceId: z.string().uuid().optional(),
  billId: z.string().uuid().optional(),
  amountMajor: positiveMoneySchema.optional(),
  amountMinor: minorStringSchema.optional(),
  reference: z.string().trim().max(120).optional(),
  memo: z.string().trim().max(500).optional(),
});

export const createBankReconciliationSchema = z.object({
  bankAccountId: z.string().uuid(),
  statementDate: isoDateSchema,
  statementBalanceMajor: z.string().trim().regex(/^-?\d+(?:\.\d{1,3})?$/, 'Enter a valid statement balance'),
  reconciledLineIds: z.array(z.string().uuid()).default([]),
});

export type CreatePdcInput = z.infer<typeof createPdcSchema>;
export type TransitionPdcInput = z.infer<typeof transitionPdcSchema>;
export type PostBankTransferInput = z.infer<typeof postBankTransferSchema>;
export type PostCashVoucherInput = z.infer<typeof postCashVoucherSchema>;
export type PostContraPaymentInput = z.infer<typeof postContraPaymentSchema>;
export type CreateBankReconciliationInput = z.infer<typeof createBankReconciliationSchema>;

const chequeFieldSchema = z.object({
  x: z.number().min(0).max(260),
  y: z.number().min(0).max(150),
  width: z.number().min(5).max(260),
  size: z.number().min(6).max(24),
  align: z.enum(['start', 'middle', 'end']),
  rotation: z.number().min(-90).max(90),
  bold: z.boolean(),
  enabled: z.boolean(),
});

export const chequeFormatSchema = z.object({
  name: z.string().trim().min(1).max(64),
  bank: z.string().trim().max(120),
  width: z.number().min(120).max(260),
  height: z.number().min(60).max(150),
  offsetX: z.number().min(-40).max(40),
  offsetY: z.number().min(-40).max(40),
  dateStyle: z.enum(['boxed', 'slash', 'dash']),
  pitch: z.number().min(2).max(12),
  stars: z.boolean(),
  fields: z.object({
    date: chequeFieldSchema, payee: chequeFieldSchema, amount: chequeFieldSchema,
    words: chequeFieldSchema, number: chequeFieldSchema, crossing: chequeFieldSchema,
  }).refine(f => f.date.enabled && f.payee.enabled && f.amount.enabled && f.words.enabled),
});

export type ChequeFormat = z.infer<typeof chequeFormatSchema>;
