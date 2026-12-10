import { z } from 'zod';
import { VALID_CURRENCY_CODES } from './currencies.js';
import { exchangeRateInputSchema } from './fx-rate.js';
import { isoDateSchema } from './schemas.js';

const signedForeignMoneySchema = z.union([
  z.string().regex(/^-?\d+(\.\d{1,4})?$/, 'Expected signed decimal string'),
  z.number().finite().refine((v) => v !== 0 && Math.abs(v) <= 90_000_000_000_000, 'Expected non-zero finite amount'),
]);

const signedMinorStringSchema = z
  .string()
  .regex(/^-?\d+$/, 'Expected signed integer minor units')
  .refine((v) => v !== '0' && v !== '-0', 'Foreign balance cannot be zero');

export const currencyCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine((code) => VALID_CURRENCY_CODES.has(code), 'Unsupported ISO-4217 currency code');

export const upsertExchangeRateSchema = z.object({
  currencyCode: currencyCodeSchema,
  effectiveDate: isoDateSchema,
  rateToBase: exchangeRateInputSchema,
  source: z.string().trim().max(32).default('manual'),
});

export const postFxRevaluationSchema = z.object({
  revaluationDate: isoDateSchema,
  accountCode: z.string().min(1),
  currencyCode: currencyCodeSchema,
  foreignBalanceMajor: signedForeignMoneySchema.optional(),
  foreignBalanceMinor: signedMinorStringSchema.optional(),
  balanceSide: z.enum(['debit', 'credit']).optional(),
  closingRate: exchangeRateInputSchema,
  businessUnitId: z.string().uuid().optional(),
  notes: z.string().trim().max(500).optional(),
});

export const runMonthEndRevaluationSchema = z.object({
  revaluationDate: isoDateSchema,
  reversalDate: isoDateSchema,
  closingRates: z.record(currencyCodeSchema, exchangeRateInputSchema).optional(),
  notes: z.string().trim().max(500).optional(),
});

export type UpsertExchangeRateInput = z.infer<typeof upsertExchangeRateSchema>;
export type PostFxRevaluationInput = z.infer<typeof postFxRevaluationSchema>;
export type RunMonthEndRevaluationInput = z.infer<typeof runMonthEndRevaluationSchema>;
