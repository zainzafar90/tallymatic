import { z } from 'zod';
import { FISCAL_MODES } from './enums.js';
import { exchangeRateInputSchema } from './fx-rate.js';
import { isoDateSchema } from './schemas.js';

const MAX_OPENING_BALANCE = 1_000_000_000_000;

const signedDecimalMoneySchema = z.union([
  z.string().regex(/^-?\d{1,12}(\.\d{1,4})?$/, 'Expected decimal amount within ±1 trillion'),
  z.number().finite().min(-MAX_OPENING_BALANCE).max(MAX_OPENING_BALANCE),
]);

function isSafeHttpsLogoUrl(val: string | null | undefined): boolean {
  if (!val) {
    return true;
  }

  try {
    const parsed = new URL(val);

    return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export const fiscalModeSchema = z.enum(FISCAL_MODES);

export const updateOrganizationProfileSchema = z.object({
  name: z.string().trim().min(2).max(200).optional(),
  legalName: z.string().trim().max(255).nullable().optional(),
  ntn: z.string().trim().max(40).nullable().optional(),
  stn: z.string().trim().max(40).nullable().optional(),
  address: z.string().trim().max(500).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.string().trim().email().max(160).or(z.literal('')).nullable().optional(),
  logoUrl: z.string().trim().max(500).refine(isSafeHttpsLogoUrl, 'Logo URL must be a valid https:// URL').nullable().optional(),
  fiscalYearEndMmdd: z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/).optional(),
  fiscalMode: fiscalModeSchema.optional(),
  fbrPosId: z.string().trim().max(64).nullable().optional(),
  businessUnitLabel: z.string().trim().min(2).max(60).optional(),
});

export const createAccountSchema = z.object({
  code: z.string().trim().regex(/^[A-Za-z0-9-]{3,16}$/, 'Account code must be 3-16 letters/digits'),
  name: z.string().trim().min(2).max(200),
  sectionId: z.string().uuid(),
  description: z.string().trim().max(500).optional(),
  currencyCode: z.string().trim().length(3).default('PKR'),
  isBankOrCash: z.boolean().default(false),
  allowPaymentReceipt: z.boolean().default(true),
  allowOverdraft: z.boolean().default(false),
  bankName: z.string().trim().max(160).optional(),
  bankAccountNo: z.string().trim().max(80).optional(),
  iban: z.string().trim().max(48).optional(),
  openingBalanceMajor: signedDecimalMoneySchema.optional(),
  openingExchangeRate: exchangeRateInputSchema.optional(),
  openingDate: isoDateSchema.optional(),
});

export const updateAccountSchema = z.object({
  name: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  allowPaymentReceipt: z.boolean().optional(),
  allowOverdraft: z.boolean().optional(),
  bankName: z.string().trim().max(160).nullable().optional(),
  bankAccountNo: z.string().trim().max(80).nullable().optional(),
  iban: z.string().trim().max(48).nullable().optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

export type UpdateOrganizationProfileInput = z.infer<typeof updateOrganizationProfileSchema>;
export type CreateAccountInput = z.infer<typeof createAccountSchema>;
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;
