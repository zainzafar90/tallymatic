import { and, eq, inArray, lte } from 'drizzle-orm';
import { computeFxRevaluationDeltaMinor } from '@tallymatic/accounting-core';
import {
  accounts,
  auditLogs,
  fxRevaluations,
  journalEntries,
  journalLines,
  organizations,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { CURRENCY_BY_CODE, type PostFxRevaluationInput } from '@tallymatic/shared';
import { DomainError, ForbiddenError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { resolveSignedForeignMinor } from './fx-rate.service.js';

export { upsertExchangeRate } from './fx-rate.service.js';

export async function postFxRevaluation(
  db: TallymaticDb,
  input: PostFxRevaluationInput & { organizationId: string; actorId?: string; canViewBanks?: boolean; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, canViewBanks, idempotencyKey, ...payload } = input;

    if (canViewBanks === false) {
      const [acctCheck] = await tx
        .select({ isBankOrCash: accounts.isBankOrCash })
        .from(accounts)
        .where(and(eq(accounts.organizationId, organizationId), eq(accounts.code, payload.accountCode)))
        .limit(1);

      if (acctCheck?.isBankOrCash) {
        throw new ForbiddenError('Revaluing bank or cash accounts requires bank_accounts:view permission');
      }
    }

    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/fx/revalue',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        const currencyCode = payload.currencyCode.toUpperCase();
        const [defaults, [org]] = await Promise.all([
          resolveTenantDefaultsTx(tx, organizationId),
          tx.select({ baseCurrency: organizations.baseCurrency }).from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        ]);
        const baseCurrency = (org?.baseCurrency ?? 'PKR').toUpperCase();

        if (currencyCode === baseCurrency) {
          throw new DomainError(`Cannot revalue base currency ${baseCurrency}`, 400, 'BASE_CURRENCY_REVAL_FORBIDDEN');
        }

        const [acct] = await tx
          .select()
          .from(accounts)
          .where(and(eq(accounts.organizationId, organizationId), eq(accounts.code, payload.accountCode)))
          .for('update');

        if (!acct || acct.status !== 'active' || acct.isControlAccount) {
          throw new NotFoundError(`Active non-control account ${payload.accountCode} not found`);
        }

        if (acct.category !== 'asset' && acct.category !== 'liability') {
          throw new DomainError(
            `Only monetary asset or liability accounts can be FX-revalued (got ${acct.category})`,
            400,
            'NON_MONETARY_ACCOUNT'
          );
        }

        const foreignDigits = CURRENCY_BY_CODE.get(currencyCode)?.minorDigits ?? 2;
        const baseDigits = CURRENCY_BY_CODE.get(baseCurrency)?.minorDigits ?? 2;
        const foreignBalanceMinor = resolveSignedForeignMinor(payload, foreignDigits, acct.category);

        const lineFilters = [eq(journalLines.accountId, acct.id)];

        if (payload.businessUnitId) {
          lineFilters.push(eq(journalLines.businessUnitId, payload.businessUnitId));
        }

        const [entryRows, lineRows] = await Promise.all([
          tx
            .select({ id: journalEntries.id })
            .from(journalEntries)
            .where(
              and(
                inArray(journalEntries.status, ['posted', 'reversed']),
                lte(journalEntries.entryDate, payload.revaluationDate)
              )
            ),
          tx.select().from(journalLines).where(and(...lineFilters)),
        ]);
        const activeIds = new Set(entryRows.map((e) => e.id));
        const historicalBaseMinor = lineRows
          .filter((l) => activeIds.has(l.journalEntryId))
          .reduce((sum, l) => sum + l.debitBaseMinor - l.creditBaseMinor, 0n);

        const { revaluedBaseMinor, gainLossMinor } = computeFxRevaluationDeltaMinor({
          foreignBalanceMinor,
          historicalBaseMinor,
          closingRate: payload.closingRate,
          foreignMinorDigits: foreignDigits,
          baseMinorDigits: baseDigits,
        });

        if (gainLossMinor === 0n) {
          throw new DomainError('Account base balance already matches closing FX rate', 400, 'NO_FX_DELTA');
        }

        const isGain = gainLossMinor > 0n;
        const absDelta = isGain ? gainLossMinor : -gainLossMinor;
        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'FXR');
        const journal = await postJournalInTx(tx, {
          organizationId,
          branchId: defaults.branchId,
          actorId,
          voucherType: 'FXR',
          voucherNo,
          entryDate: payload.revaluationDate,
          reference: `${currencyCode}@${payload.closingRate}`,
          memo: payload.notes ?? `FX Revaluation ${currencyCode} (${acct.code}) @ ${payload.closingRate}`,
          lines: isGain
            ? [
                {
                  accountCode: acct.code,
                  description: `${voucherNo} FX gain adjustment`,
                  debitBaseMinor: absDelta,
                  creditBaseMinor: 0n,
                  businessUnitId: payload.businessUnitId,
                },
                {
                  accountCode: NOMINAL_CODES.FX_REALIZED_GAIN,
                  description: `${voucherNo} FX gain ${currencyCode}`,
                  debitBaseMinor: 0n,
                  creditBaseMinor: absDelta,
                  businessUnitId: payload.businessUnitId,
                },
              ]
            : [
                {
                  accountCode: NOMINAL_CODES.FX_REALIZED_LOSS,
                  description: `${voucherNo} FX loss ${currencyCode}`,
                  debitBaseMinor: absDelta,
                  creditBaseMinor: 0n,
                  businessUnitId: payload.businessUnitId,
                },
                {
                  accountCode: acct.code,
                  description: `${voucherNo} FX loss adjustment`,
                  debitBaseMinor: 0n,
                  creditBaseMinor: absDelta,
                  businessUnitId: payload.businessUnitId,
                },
              ],
        });

        const [reval] = await tx
          .insert(fxRevaluations)
          .values({
            organizationId,
            voucherNo,
            revaluationDate: payload.revaluationDate,
            accountId: acct.id,
            currencyCode,
            foreignBalanceMinor,
            closingRate: payload.closingRate.toFixed(8),
            gainLossMinor,
            journalEntryId: journal.id,
            notes: payload.notes ?? null,
            createdBy: actorId,
          })
          .returning();

        if (!reval) {
          throw new DomainError('Failed to save FX revaluation record', 500, 'FX_REVAL_FAILED');
        }

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'post',
          entityType: 'fx_revaluation',
          entityId: reval.id,
          diffJson: {
            voucherNo,
            currencyCode,
            closingRate: payload.closingRate,
            revaluedBaseMinor: revaluedBaseMinor.toString(),
            gainLossMinor: gainLossMinor.toString(),
          },
        });

        return {
          id: reval.id,
          voucherNo,
          journalEntryId: journal.id,
          revaluedBaseMinor: revaluedBaseMinor.toString(),
          gainLossMinor: gainLossMinor.toString(),
        };
      },
    });

    return { revaluation: result, replayed };
  });
}
