import { eq } from 'drizzle-orm';
import { auditLogs, exchangeRates, organizations, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import {
  minorStringToBigInt,
  normalizeExchangeRateString,
  toMinor,
  type PostFxRevaluationInput,
  type UpsertExchangeRateInput,
} from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';

export function resolveSignedForeignMinor(
  payload: PostFxRevaluationInput,
  minorDigits: number,
  accountCategory: string
): bigint {
  let raw: bigint;

  if (payload.foreignBalanceMinor !== undefined) {
    raw = minorStringToBigInt(payload.foreignBalanceMinor);
  } else if (payload.foreignBalanceMajor !== undefined) {
    raw = toMinor(payload.foreignBalanceMajor, minorDigits);
  } else {
    throw new DomainError('FX revaluation requires foreign balance amount', 400, 'MISSING_FOREIGN_BALANCE');
  }

  if (raw === 0n) {
    throw new DomainError('Foreign balance cannot be zero', 400, 'ZERO_FOREIGN_BALANCE');
  }

  if (payload.balanceSide === 'credit' && raw > 0n) {
    return -raw;
  }

  if (payload.balanceSide === 'debit' && raw < 0n) {
    return -raw;
  }

  if (!payload.balanceSide && accountCategory === 'liability' && raw > 0n) {
    return -raw;
  }

  return raw;
}

export async function upsertExchangeRate(
  db: TallymaticDb,
  input: UpsertExchangeRateInput & { organizationId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const code = input.currencyCode.toUpperCase();
    const [org] = await tx
      .select({ baseCurrency: organizations.baseCurrency })
      .from(organizations)
      .where(eq(organizations.id, input.organizationId))
      .limit(1);
    const baseCurrency = (org?.baseCurrency ?? 'PKR').toUpperCase();

    if (code === baseCurrency) {
      throw new DomainError(
        `Cannot set exchange rate for base currency ${baseCurrency}`,
        400,
        'BASE_CURRENCY_RATE_FORBIDDEN'
      );
    }

    const normalizedRate = normalizeExchangeRateString(input.rateToBase);
    const [row] = await tx
      .insert(exchangeRates)
      .values({
        organizationId: input.organizationId,
        currencyCode: code,
        effectiveDate: input.effectiveDate,
        rateToBase: normalizedRate,
        source: input.source,
      })
      .onConflictDoUpdate({
        target: [exchangeRates.organizationId, exchangeRates.currencyCode, exchangeRates.effectiveDate],
        set: { rateToBase: normalizedRate, source: input.source },
      })
      .returning();

    if (!row) {
      throw new DomainError('Failed to save exchange rate', 500, 'FX_RATE_SAVE_FAILED');
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'update',
      entityType: 'exchange_rate',
      entityId: row.id,
      diffJson: { currencyCode: code, effectiveDate: input.effectiveDate, rateToBase: input.rateToBase },
    });

    return {
      rate: {
        id: row.id,
        currencyCode: row.currencyCode,
        effectiveDate: row.effectiveDate,
        rateToBase: Number(row.rateToBase),
      },
    };
  });
}
