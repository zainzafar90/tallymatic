import { and, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import {
  exchangeRates,
  journalEntries,
  journalLines,
  organizations,
  type TallymaticTx,
} from '@tallymatic/db';
import {
  CURRENCY_BY_CODE,
  normalizeExchangeRateString,
  type ExchangeRateInput,
} from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';

export interface ResolvedDocumentFx {
  baseCurrency: string;
  baseDigits: number;
  currencyCode: string;
  foreignDigits: number;
  isForeign: boolean;
  rateStr: string;
}

export async function resolveOrgBaseCurrencyTx(
  tx: TallymaticTx,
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
  tx: TallymaticTx,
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

/* Call only after locking accounts row FOR UPDATE */
export async function queryForeignBankPoolTx(
  tx: TallymaticTx,
  organizationId: string,
  bankAccountId: string
): Promise<{ balanceTxnMinor: bigint; balanceBaseMinor: bigint }> {
  const [row] = await tx
    .select({
      balanceTxnMinor: sql<string>`COALESCE(SUM(${journalLines.debitTxnMinor} - ${journalLines.creditTxnMinor}), 0)`,
      balanceBaseMinor: sql<string>`COALESCE(SUM(${journalLines.debitBaseMinor} - ${journalLines.creditBaseMinor}), 0)`,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
    .where(
      and(
        eq(journalLines.organizationId, organizationId),
        eq(journalLines.accountId, bankAccountId),
        inArray(journalEntries.status, ['posted', 'reversed'])
      )
    );

  return {
    balanceTxnMinor: BigInt(row?.balanceTxnMinor ?? '0'),
    balanceBaseMinor: BigInt(row?.balanceBaseMinor ?? '0'),
  };
}
