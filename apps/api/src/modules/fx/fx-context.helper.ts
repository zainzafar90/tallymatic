import { and, desc, eq, lte } from 'drizzle-orm';
import { AccountingValidationError } from '@tezaccount/accounting-core';
import { exchangeRates, organizations, type TezAccountTx } from '@tezaccount/db';
import {
  CURRENCY_BY_CODE,
  FX_RATE_SCALE,
  formatExchangeRateScaled,
  normalizeExchangeRateString,
  type ExchangeRateInput,
  type ExchangeRateScaled,
} from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';

export {
  assertNoLaterForeignBankTxnTx,
  notPairedFxrSql,
  planForeignBankInflowTx,
  queryForeignBankPoolTx,
  resolveForeignBankOutflowTx,
} from './fx-bank-pool.helper.js';

export function computeStrictCarryingRelief(params: {
  settledTxnMinor: bigint;
  remainingTxnMinor: bigint;
  remainingBaseMinor: bigint;
  label: string;
}): bigint {
  const { settledTxnMinor, remainingTxnMinor, remainingBaseMinor, label } = params;

  if (settledTxnMinor <= 0n) {
    return 0n;
  }

  if (settledTxnMinor === remainingTxnMinor) {
    if (remainingBaseMinor <= 0n) {
      throw new AccountingValidationError(`Cannot settle ${label} with zero base carrying amount`, 'FX_CARRYING_BASE_TOO_SMALL');
    }

    return remainingBaseMinor;
  }

  if (remainingBaseMinor <= 1n) {
    throw new AccountingValidationError(
      `Cannot partially settle ${label} carrying only 1 base minor unit; settle in full`,
      'FX_CARRYING_BASE_TOO_SMALL'
    );
  }

  const raw = (remainingBaseMinor * settledTxnMinor + remainingTxnMinor / 2n) / remainingTxnMinor;

  if (raw < 1n) {
    return 1n;
  }

  if (raw >= remainingBaseMinor) {
    return remainingBaseMinor - 1n;
  }

  return raw;
}

export interface ResolvedDocumentFx {
  baseCurrency: string;
  baseDigits: number;
  currencyCode: string;
  foreignDigits: number;
  isForeign: boolean;
  rateStr: string;
}

export function deriveUnitRateString(
  baseMinor: bigint,
  txnMinor: bigint,
  foreignDigits: number,
  baseDigits: number
): string {
  if (baseMinor <= 0n || txnMinor <= 0n) {
    return formatExchangeRateScaled(FX_RATE_SCALE as ExchangeRateScaled);
  }

  const foreignFactor = 10n ** BigInt(foreignDigits);
  const baseFactor = 10n ** BigInt(baseDigits);
  const num = baseMinor * foreignFactor * FX_RATE_SCALE;
  const den = txnMinor * baseFactor;
  const scaled = (num + den / 2n) / den;

  return formatExchangeRateScaled((scaled > 0n ? scaled : 1n) as ExchangeRateScaled);
}

export async function resolveOrgBaseCurrencyTx(
  tx: TezAccountTx,
  organizationId: string
): Promise<{ baseCurrency: string; baseDigits: number }> {
  const [org] = await tx
    .select({ baseCurrency: organizations.baseCurrency })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  const baseCurrency = (org?.baseCurrency ?? 'PKR').toUpperCase();
  const baseDigits = CURRENCY_BY_CODE.get(baseCurrency)?.minorDigits ?? 2;

  return { baseCurrency, baseDigits };
}

export async function resolveEffectiveExchangeRateTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    currencyCode?: string | null;
    asOfDate: string;
    explicitRate?: ExchangeRateInput;
  }
): Promise<ResolvedDocumentFx> {
  const { baseCurrency, baseDigits } = await resolveOrgBaseCurrencyTx(tx, params.organizationId);
  const currencyCode = (params.currencyCode ?? baseCurrency).toUpperCase();
  const foreignDigits = CURRENCY_BY_CODE.get(currencyCode)?.minorDigits ?? 2;

  if (currencyCode === baseCurrency) {
    return {
      baseCurrency,
      baseDigits,
      currencyCode: baseCurrency,
      foreignDigits: baseDigits,
      isForeign: false,
      rateStr: '1.00000000',
    };
  }

  if (params.explicitRate !== undefined) {
    return {
      baseCurrency,
      baseDigits,
      currencyCode,
      foreignDigits,
      isForeign: true,
      rateStr: normalizeExchangeRateString(params.explicitRate),
    };
  }

  const [latest] = await tx
    .select({ rateToBase: exchangeRates.rateToBase })
    .from(exchangeRates)
    .where(
      and(
        eq(exchangeRates.organizationId, params.organizationId),
        eq(exchangeRates.currencyCode, currencyCode),
        lte(exchangeRates.effectiveDate, params.asOfDate)
      )
    )
    .orderBy(desc(exchangeRates.effectiveDate))
    .limit(1);

  if (!latest) {
    throw new DomainError(
      `No exchange rate configured for ${currencyCode} on or before ${params.asOfDate}; enter a rate or save one in FX`,
      400,
      'MISSING_FX_RATE'
    );
  }

  return {
    baseCurrency,
    baseDigits,
    currencyCode,
    foreignDigits,
    isForeign: true,
    rateStr: normalizeExchangeRateString(latest.rateToBase),
  };
}
