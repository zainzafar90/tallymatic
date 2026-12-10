import { and, asc, eq, inArray, or } from 'drizzle-orm';
import { computeFxRevaluationDeltaMinor, type JournalLineInput } from '@tallymatic/accounting-core';
import { accounts, auditLogs, fxRevaluations, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import { minorToNumber, normalizeExchangeRateString, type RunMonthEndRevaluationInput } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { resolveEffectiveExchangeRateTx } from './fx-context.helper.js';
import { collectFxExposuresTx } from './fx-exposures.query.js';

export { listFxExposures } from './fx-exposures.query.js';

export async function runMonthEndFxRevaluation(
  db: TallymaticDb,
  input: RunMonthEndRevaluationInput & { organizationId: string; actorId?: string; canViewBanks?: boolean; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, canViewBanks, idempotencyKey, ...payload } = input;

    if (payload.reversalDate <= payload.revaluationDate) {
      throw new DomainError('Reversal date must be strictly after revaluation date', 400, 'INVALID_REVERSAL_DATE');
    }

    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId, scope: 'POST:/api/fx/revalue-month-end', idempotencyKey, requestPayload: payload, statusCode: 201,
      execute: async () => {
        /* Serialize concurrent month-end revaluations in deterministic ID order */
        await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(
            and(
              eq(accounts.organizationId, organizationId),
              or(
                eq(accounts.isBankOrCash, true),
                inArray(accounts.code, [
                  NOMINAL_CODES.TRADE_CREDITORS,
                  NOMINAL_CODES.LC_LIABILITY,
                  NOMINAL_CODES.FX_UNREALIZED_GAIN,
                  NOMINAL_CODES.FX_UNREALIZED_LOSS,
                ])
              )
            )
          )
          .orderBy(asc(accounts.id))
          .for('update');

        const [defaults, { baseCurrency, baseDigits, exposures }] = await Promise.all([
          resolveTenantDefaultsTx(tx, organizationId),
          collectFxExposuresTx(tx, organizationId, payload.revaluationDate, canViewBanks !== false),
        ]);
        const posted: Array<{ voucherNo: string; reversalVoucherNo: string; kind: string; currencyCode: string; label: string; gainLoss: number }> = [];

        for (const exp of exposures) {
          const explicit = payload.closingRates?.[exp.currencyCode];
          const fx = await resolveEffectiveExchangeRateTx(tx, {
            organizationId, currencyCode: exp.currencyCode, asOfDate: payload.revaluationDate, explicitRate: explicit,
          });
          const closingRateStr = normalizeExchangeRateString(fx.rateStr);
          const { gainLossMinor } = computeFxRevaluationDeltaMinor({
            foreignBalanceMinor: exp.foreignBalanceMinor,
            historicalBaseMinor: exp.historicalBaseMinor,
            closingRate: closingRateStr,
            foreignMinorDigits: exp.foreignDigits,
            baseMinorDigits: baseDigits,
          });

          if (gainLossMinor === 0n) {
            continue;
          }

          const isGain = gainLossMinor > 0n;
          const absDelta = isGain ? gainLossMinor : -gainLossMinor;
          const label = exp.partyName ? `${exp.accountName} (${exp.partyName})` : exp.accountName;
          const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'FXR', payload.revaluationDate);
          const reversalVoucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'FXR', payload.reversalDate);
          const monetaryMeta = {
            accountCode: exp.accountCode,
            currencyCode: exp.currencyCode,
            exchangeRate: closingRateStr,
            debitTxnMinor: 0n,
            creditTxnMinor: 0n,
            partyType: exp.partyId ? ('supplier' as const) : undefined,
            partyId: exp.partyId ?? undefined,
          };
          const lines: JournalLineInput[] = isGain
            ? [
                { ...monetaryMeta, description: `${voucherNo} unrealized FX gain (${label})`, debitBaseMinor: absDelta, creditBaseMinor: 0n },
                { accountCode: NOMINAL_CODES.FX_UNREALIZED_GAIN, description: `${voucherNo} FX unrealized gain ${exp.currencyCode}`, currencyCode: baseCurrency, debitBaseMinor: 0n, creditBaseMinor: absDelta },
              ]
            : [
                { accountCode: NOMINAL_CODES.FX_UNREALIZED_LOSS, description: `${voucherNo} FX unrealized loss ${exp.currencyCode}`, currencyCode: baseCurrency, debitBaseMinor: absDelta, creditBaseMinor: 0n },
                { ...monetaryMeta, description: `${voucherNo} unrealized FX loss (${label})`, debitBaseMinor: 0n, creditBaseMinor: absDelta },
              ];
          const journal = await postJournalInTx(tx, {
            organizationId, branchId: defaults.branchId, actorId, voucherType: 'FXR', voucherNo,
            entryDate: payload.revaluationDate, reference: `${exp.currencyCode}@${closingRateStr}`,
            memo: payload.notes ?? `Month-End FX Revaluation ${exp.currencyCode} (${label})`,
            sourceEntityType: 'fx_month_end_revaluation', lines,
          });
          const revLines: JournalLineInput[] = lines.map((l) => ({
            ...l,
            description: `Auto-reverse ${l.description ?? voucherNo}`,
            debitBaseMinor: l.creditBaseMinor,
            creditBaseMinor: l.debitBaseMinor,
            debitTxnMinor: l.creditTxnMinor ?? l.creditBaseMinor,
            creditTxnMinor: l.debitTxnMinor ?? l.debitBaseMinor,
          }));
          const revJournal = await postJournalInTx(tx, {
            organizationId, branchId: defaults.branchId, actorId, voucherType: 'FXR', voucherNo: reversalVoucherNo,
            entryDate: payload.reversalDate, reference: `REV-AUTO:${voucherNo}`,
            memo: `Auto-reversal of ${voucherNo} (${exp.currencyCode})`,
            sourceEntityType: 'fx_month_end_revaluation', lines: revLines,
          });

          await tx.insert(fxRevaluations).values({
            organizationId, voucherNo, revaluationDate: payload.revaluationDate, revaluationKind: exp.kind,
            accountId: exp.accountId, partyId: exp.partyId, currencyCode: exp.currencyCode,
            foreignBalanceMinor: exp.foreignBalanceMinor, closingRate: closingRateStr, gainLossMinor,
            journalEntryId: journal.id, reversalDate: payload.reversalDate, reversalJournalEntryId: revJournal.id,
            notes: payload.notes ?? null, createdBy: actorId,
          });
          posted.push({ voucherNo, reversalVoucherNo, kind: exp.kind, currencyCode: exp.currencyCode, label, gainLoss: minorToNumber(gainLossMinor) });
        }

        await tx.insert(auditLogs).values({
          organizationId, actorId, eventType: 'post', entityType: 'fx_month_end_revaluation',
          diffJson: { revaluationDate: payload.revaluationDate, reversalDate: payload.reversalDate, count: posted.length },
        });

        return { revaluationDate: payload.revaluationDate, reversalDate: payload.reversalDate, count: posted.length, entries: posted };
      },
    });

    return { batch: result, replayed };
  });
}
