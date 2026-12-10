import { z } from 'zod';

export const FX_RATE_SCALE = 100_000_000n;
const FX_RATE_DIGITS = 8;
const MAX_RATE_SCALED = 1_000_000_000n * FX_RATE_SCALE;

export type ExchangeRateScaled = bigint & { readonly __brand: 'ExchangeRateScaled' };
export type ExchangeRateInput = string | number | ExchangeRateScaled;

function parseRateDecimalString(raw: string): ExchangeRateScaled {
  const cleaned = raw.trim().replace(/,/g, '');

  if (!/^\d+(\.\d+)?$/.test(cleaned)) {
    throw new Error(`Invalid FX exchange rate string: "${raw}"`);
  }

  const [whole = '0', frac = ''] = cleaned.split('.');
  const padded = (frac + '0'.repeat(FX_RATE_DIGITS + 1)).slice(0, FX_RATE_DIGITS + 1);
  let scaled = BigInt(whole) * FX_RATE_SCALE + BigInt(padded.slice(0, FX_RATE_DIGITS));

  /* Half-up rounding on 9th fractional digit */
  if (Number(padded[FX_RATE_DIGITS]) >= 5) {
    scaled += 1n;
  }

  if (scaled <= 0n || scaled > MAX_RATE_SCALED) {
    throw new Error(`FX exchange rate out of valid range: "${raw}"`);
  }

  return scaled as ExchangeRateScaled;
}

export function parseExchangeRateScaled(raw: ExchangeRateInput): ExchangeRateScaled {
  if (typeof raw === 'bigint') {
    if (raw <= 0n || raw > MAX_RATE_SCALED) {
      throw new Error(`FX scaled rate out of valid range: ${raw.toString()}`);
    }

    return raw as ExchangeRateScaled;
  }

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0 || raw > 1_000_000_000) {
      throw new Error(`Invalid FX exchange rate number: ${raw}`);
    }

    const str = raw.toString().includes('e') || raw.toString().includes('E')
      ? raw.toFixed(12)
      : raw.toString();

    return parseRateDecimalString(str);
  }

  return parseRateDecimalString(raw);
}

export function formatExchangeRateScaled(rate: ExchangeRateScaled): string {
  const whole = rate / FX_RATE_SCALE;
  const frac = (rate % FX_RATE_SCALE).toString().padStart(FX_RATE_DIGITS, '0');

  return `${whole.toString()}.${frac}`;
}

export function normalizeExchangeRateString(raw: ExchangeRateInput): string {
  return formatExchangeRateScaled(parseExchangeRateScaled(raw));
}

export const exchangeRateInputSchema = z.union([
  z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,8})?$/, 'Expected positive decimal exchange rate up to 8 decimals')
    .refine((v) => {
      try {
        return parseExchangeRateScaled(v) > 0n;
      } catch {
        return false;
      }
    }, 'Exchange rate must be strictly positive'),
  z.number().finite().positive().max(1_000_000),
]);
