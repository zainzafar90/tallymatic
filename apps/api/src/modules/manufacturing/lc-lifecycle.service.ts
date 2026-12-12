import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  computeLcSettlement, lcMachine, transition, type JournalLineInput, type LcStatus,
} from '@tezaccount/accounting-core';
import {
  accounts, auditLogs, lettersOfCredit, organizations, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import {
  CURRENCY_BY_CODE, minorToNumber, normalizeExchangeRateString, toMinor,
  type SettleLcInput, type UtilizeLcInput,
} from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { assertSettlementAvailableTx } from '../ledger/settlement-availability.js';
import { reconcileLcLinkedBillTx } from './lc-bill-reconcile.helper.js';
import { buildLcSettlementJournalLines } from './lc-journal.helper.js';

export { cancelLc } from './lc-cancel.service.js';

export async function utilizeLc(
  db: TezAccountDb,
  input: UtilizeLcInput & { organizationId: string; lcId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, lcId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/manufacturing/lcs/utilize',
      idempotencyKey,
      requestPayload: { lcId, ...payload },
      statusCode: 200,
      execute: async () => {
        const [lc] = await tx.select().from(lettersOfCredit)
          .where(and(eq(lettersOfCredit.id, lcId), eq(lettersOfCredit.organizationId, organizationId))).for('update');

        if (!lc) {
          throw new NotFoundError('Letter of Credit not found');
        }

        const nextState = transition(lcMachine, lc.status as LcStatus, 'UTILIZE', {}).to;
        const defaults = await resolveTenantDefaultsTx(tx, organizationId);
        const linkedBillId = payload.linkedBillId ?? lc.linkedBillId;
        let reclassBaseMinor = lc.baseAmountMinor;
        let reclassRate = lc.exchangeRate;
        let apDebitLines: JournalLineInput[] = [];

        /* Lock accounts before bill (canonical order) */
        await tx.select({ id: accounts.id }).from(accounts)
          .where(and(eq(accounts.organizationId, organizationId), inArray(accounts.code, [NOMINAL_CODES.TRADE_CREDITORS, NOMINAL_CODES.LC_LIABILITY])))
          .orderBy(asc(accounts.id))
          .for('update');

        if (linkedBillId) {
          const reconciled = await reconcileLcLinkedBillTx(tx, {
            organizationId, linkedBillId, supplierId: lc.supplierId,
            lcNumber: lc.lcNumber, lcCurrencyCode: lc.currencyCode, lcAmountMinor: lc.amountMinor,
          });

          await assertSettlementAvailableTx(tx, 'VI', [linkedBillId], payload.date);
          reclassBaseMinor = reconciled.reclassBaseMinor;
          reclassRate = reconciled.reclassRate;
          apDebitLines = reconciled.apDebitLines;
        }

        if (apDebitLines.length === 0) {
          apDebitLines = [{
            accountCode: NOMINAL_CODES.TRADE_CREDITORS, description: `${lc.lcNumber} reclassify AP`,
            currencyCode: lc.currencyCode, exchangeRate: reclassRate, debitTxnMinor: lc.amountMinor, creditTxnMinor: 0n,
            debitBaseMinor: reclassBaseMinor, creditBaseMinor: 0n, businessUnitId: lc.businessUnitId ?? undefined,
            partyType: 'supplier', partyId: lc.supplierId,
          }];
        }

        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'LC', payload.date);

        await postJournalInTx(tx, {
          organizationId, branchId: defaults.branchId, actorId, voucherType: 'LC', voucherNo,
          entryDate: payload.date, reference: lc.lcNumber, memo: payload.notes ?? `LC Document Acceptance ${lc.lcNumber}`,
          lines: [
            ...apDebitLines,
            {
              accountCode: NOMINAL_CODES.LC_LIABILITY, description: `${lc.lcNumber} LC liability`,
              currencyCode: lc.currencyCode, exchangeRate: reclassRate, debitTxnMinor: 0n, creditTxnMinor: lc.amountMinor,
              debitBaseMinor: 0n, creditBaseMinor: reclassBaseMinor, businessUnitId: lc.businessUnitId ?? undefined,
              partyType: 'supplier', partyId: lc.supplierId,
            },
          ],
        });
        await tx.update(lettersOfCredit)
          .set({ status: nextState, linkedBillId, baseAmountMinor: reclassBaseMinor, exchangeRate: reclassRate })
          .where(eq(lettersOfCredit.id, lc.id));

        return { id: lc.id, lcNumber: lc.lcNumber, status: nextState, baseAmountMinor: reclassBaseMinor.toString() };
      },
    });

    return { lc: result, replayed };
  });
}

export async function settleLc(
  db: TezAccountDb,
  input: SettleLcInput & { organizationId: string; lcId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, lcId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/manufacturing/lcs/settle',
      idempotencyKey,
      requestPayload: { lcId, ...payload },
      statusCode: 200,
      execute: async () => {
        const [lc] = await tx.select().from(lettersOfCredit)
          .where(and(eq(lettersOfCredit.id, lcId), eq(lettersOfCredit.organizationId, organizationId))).for('update');

        if (!lc) {
          throw new NotFoundError('Letter of Credit not found');
        }

        const bankCode = payload.bankAccountCode ?? NOMINAL_CODES.CURRENT_BANK;
        const [defaults, [org], [bank]] = await Promise.all([
          resolveTenantDefaultsTx(tx, organizationId),
          tx.select({ baseCurrency: organizations.baseCurrency }).from(organizations).where(eq(organizations.id, organizationId)).limit(1),
          tx.select().from(accounts).where(and(eq(accounts.organizationId, organizationId), eq(accounts.code, bankCode))).limit(1),
        ]);

        if (!bank || !bank.isBankOrCash || bank.status !== 'active') {
          throw new DomainError(`Invalid bank account ${bankCode}`, 400, 'INVALID_BANK_NOMINAL');
        }

        const baseCcy = (org?.baseCurrency ?? 'PKR').toUpperCase();

        if (bank.currencyCode.toUpperCase() !== baseCcy) {
          throw new DomainError(`LC settlement requires a ${baseCcy} bank account`, 400, 'LC_BASE_BANK_REQUIRED');
        }

        if (lc.status !== 'utilized' && lc.linkedBillId) {
          throw new DomainError('Utilize this LC against its linked supplier bill before bank settlement', 400, 'LC_UTILIZE_REQUIRED');
        }

        const baseDigits = CURRENCY_BY_CODE.get(baseCcy)?.minorDigits ?? 2;
        const foreignDigits = CURRENCY_BY_CODE.get(lc.currencyCode.toUpperCase())?.minorDigits ?? 2;
        const feesMinor = payload.bankChargesMajor !== undefined ? toMinor(payload.bankChargesMajor, baseDigits) : 0n;
        const calc = computeLcSettlement({
          foreignAmountMinor: lc.amountMinor, bookedBaseMinor: lc.baseAmountMinor, marginDepositMinor: lc.marginDepositMinor,
          settlementRate: payload.settlementRate, bankChargesMinor: feesMinor, foreignMinorDigits: foreignDigits, baseMinorDigits: baseDigits,
        });
        const liabilityCode = lc.status === 'utilized' ? NOMINAL_CODES.LC_LIABILITY : NOMINAL_CODES.TRADE_CREDITORS;
        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'LC', payload.settledDate);
        const journal = await postJournalInTx(tx, {
          organizationId, branchId: defaults.branchId, actorId, voucherType: 'LC', voucherNo,
          entryDate: payload.settledDate, reference: lc.lcNumber, memo: payload.notes ?? `LC Settlement ${lc.lcNumber} @ ${payload.settlementRate}`,
          lines: buildLcSettlementJournalLines({
            lcNumber: lc.lcNumber, settledDate: payload.settledDate, supplierId: lc.supplierId, bankCode: bank.code,
            liabilityCode, currencyCode: lc.currencyCode, exchangeRate: lc.exchangeRate, foreignAmountMinor: lc.amountMinor,
            businessUnitId: lc.businessUnitId ?? undefined, bookedBaseMinor: lc.baseAmountMinor, marginDepositMinor: lc.marginDepositMinor, calc,
          }),
        });
        const nextState = transition(lcMachine, lc.status as LcStatus, 'SETTLE', { hasSettlementJournal: true }).to;

        await tx.update(lettersOfCredit).set({
          status: nextState, settledDate: payload.settledDate, settlementRate: normalizeExchangeRateString(payload.settlementRate),
          settlementBaseMinor: calc.settlementBaseMinor, settlementJournalEntryId: journal.id, bankChargesMinor: lc.bankChargesMinor + feesMinor,
        }).where(eq(lettersOfCredit.id, lc.id));
        await tx.insert(auditLogs).values({
          organizationId, actorId, eventType: 'settle', entityType: 'letter_of_credit',
          entityId: lc.id, diffJson: { lcNumber: lc.lcNumber, settlementRate: payload.settlementRate, netBankOutflow: minorToNumber(calc.netBankOutflowMinor, baseDigits) },
        });

        return {
          id: lc.id, lcNumber: lc.lcNumber, status: nextState,
          settlementBase: minorToNumber(calc.settlementBaseMinor, baseDigits),
          fxGain: minorToNumber(calc.fxGainMinor, baseDigits),
          fxLoss: minorToNumber(calc.fxLossMinor, baseDigits),
          netBankOutflow: minorToNumber(calc.netBankOutflowMinor, baseDigits),
        };
      },
    });

    return { lc: result, replayed };
  });
}
