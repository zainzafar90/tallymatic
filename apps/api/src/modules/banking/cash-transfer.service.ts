import type { DocumentDraftRef } from '@tezaccount/shared';
import { consumeDocumentDraftTx, draftFingerprint, draftPostingKey } from '../drafts/document-draft.service.js';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { convertTxnToBaseMinor, type JournalLineInput } from '@tezaccount/accounting-core';
import { accounts, auditLogs, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { CURRENCY_BY_CODE, type PostBankTransferInput } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import {
  planForeignBankInflowTx,
  resolveEffectiveExchangeRateTx,
  resolveForeignBankOutflowTx,
  resolveOrgBaseCurrencyTx,
} from '../fx/fx-context.helper.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';

export { postCashVoucher } from './cash-voucher.service.js';

export async function postBankTransfer(
  db: TezAccountDb,
  input: PostBankTransferInput & { organizationId: string; actorId?: string; idempotencyKey?: string; draft?: DocumentDraftRef }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId, scope: 'POST:/api/banking/transfers',
      idempotencyKey: draftPostingKey({ draft: input.draft, organizationId, idempotencyKey }),
      requestPayload: { ...payload, draft: draftFingerprint(input) }, statusCode: 201,
      execute: async () => {
        await consumeDocumentDraftTx(tx, input, 'transfer');

        if (payload.fromAccountCode === payload.toAccountCode) {
          throw new DomainError('Source and destination accounts must differ', 400, 'SAME_TRANSFER_ACCOUNT');
        }

        const [defaults, { baseCurrency, baseDigits }, acctRows] = await Promise.all([
          resolveTenantDefaultsTx(tx, organizationId),
          resolveOrgBaseCurrencyTx(tx, organizationId),
          tx.select().from(accounts)
            .where(
              and(
                eq(accounts.organizationId, organizationId),
                inArray(accounts.code, [
                  payload.fromAccountCode,
                  payload.toAccountCode,
                  NOMINAL_CODES.FX_REALIZED_GAIN,
                  NOMINAL_CODES.FX_REALIZED_LOSS,
                ])
              )
            )
            .orderBy(asc(accounts.id))
            .for('update'),
        ]);
        const fromAcct = acctRows.find((a) => a.code === payload.fromAccountCode);
        const toAcct = acctRows.find((a) => a.code === payload.toAccountCode);

        if (!fromAcct || !fromAcct.isBankOrCash || fromAcct.status !== 'active') {
          throw new DomainError(`Invalid source cash/bank account ${payload.fromAccountCode}`, 400, 'INVALID_SOURCE_ACCOUNT');
        }

        if (!toAcct || !toAcct.isBankOrCash || toAcct.status !== 'active') {
          throw new DomainError(`Invalid destination cash/bank account ${payload.toAccountCode}`, 400, 'INVALID_DEST_ACCOUNT');
        }

        const fromCcy = fromAcct.currencyCode.toUpperCase();
        const toCcy = toAcct.currencyCode.toUpperCase();
        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'TRI', payload.transferDate);
        const settledIso = `${payload.transferDate}T00:00:00.000Z`;
        let lines: JournalLineInput[];
        let baseAmountMinor: bigint;

        if (fromCcy === baseCurrency && toCcy === baseCurrency) {
          baseAmountMinor = resolveMoneyMinor(payload.amountMinor, payload.amountMajor, 'transfer', baseDigits);

          if (baseAmountMinor <= 0n) {
            throw new DomainError('Transfer amount must be positive', 400, 'INVALID_AMOUNT');
          }

          lines = [
            { accountCode: toAcct.code, description: `${voucherNo} transfer in from ${fromAcct.code}`, debitBaseMinor: baseAmountMinor, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
            { accountCode: fromAcct.code, description: `${voucherNo} transfer out to ${toAcct.code}`, debitBaseMinor: 0n, creditBaseMinor: baseAmountMinor, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
          ];
        } else if (fromCcy === baseCurrency && toCcy !== baseCurrency) {
          const fx = await resolveEffectiveExchangeRateTx(tx, { organizationId, currencyCode: toCcy, asOfDate: payload.transferDate, explicitRate: payload.exchangeRate });
          const txnMinor = resolveMoneyMinor(payload.amountMinor, payload.amountMajor, 'transfer', fx.foreignDigits);

          if (txnMinor <= 0n) {
            throw new DomainError('Transfer amount must be positive', 400, 'INVALID_AMOUNT');
          }

          baseAmountMinor = convertTxnToBaseMinor(txnMinor, fx.rateStr, fx.foreignDigits, baseDigits);
          const inflow = await planForeignBankInflowTx(tx, {
            organizationId,
            bankAccount: toAcct,
            inflowTxnMinor: txnMinor,
            inflowBaseMinor: baseAmountMinor,
            asOfDate: payload.transferDate,
            currencyCode: toCcy,
            foreignDigits: fx.foreignDigits,
            baseDigits,
          });

          lines = [
            { accountCode: toAcct.code, description: `${voucherNo} fund ${toCcy} bank`, currencyCode: toCcy, exchangeRate: inflow.rateStr, debitTxnMinor: txnMinor, creditTxnMinor: 0n, debitBaseMinor: inflow.bankDebitBaseMinor, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
            { accountCode: fromAcct.code, description: `${voucherNo} transfer to ${toAcct.code}`, currencyCode: baseCurrency, debitBaseMinor: 0n, creditBaseMinor: baseAmountMinor, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
          ];

          if (inflow.realizedFxDiffMinor > 0n) {
            lines.push({ accountCode: NOMINAL_CODES.FX_REALIZED_GAIN, description: `${voucherNo} FX overdraft repayment gain`, currencyCode: baseCurrency, debitBaseMinor: 0n, creditBaseMinor: inflow.realizedFxDiffMinor, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso });
          } else if (inflow.realizedFxDiffMinor < 0n) {
            lines.push({ accountCode: NOMINAL_CODES.FX_REALIZED_LOSS, description: `${voucherNo} FX overdraft repayment loss`, currencyCode: baseCurrency, debitBaseMinor: -inflow.realizedFxDiffMinor, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso });
          }
        } else if (fromCcy !== baseCurrency && toCcy === baseCurrency) {
          const fx = await resolveEffectiveExchangeRateTx(tx, { organizationId, currencyCode: fromCcy, asOfDate: payload.transferDate, explicitRate: payload.exchangeRate });
          const txnMinor = resolveMoneyMinor(payload.amountMinor, payload.amountMajor, 'transfer', fx.foreignDigits);

          if (txnMinor <= 0n) {
            throw new DomainError('Transfer amount must be positive', 400, 'INVALID_AMOUNT');
          }

          const outflow = await resolveForeignBankOutflowTx(tx, {
            organizationId,
            bankAccount: fromAcct,
            paidTxnMinor: txnMinor,
            asOfDate: payload.transferDate,
            currencyCode: fromCcy,
            foreignDigits: fx.foreignDigits,
            baseDigits,
            explicitRate: payload.exchangeRate,
          });
          const proceedsBase = convertTxnToBaseMinor(txnMinor, fx.rateStr, fx.foreignDigits, baseDigits);
          const fxDiff = proceedsBase - outflow.relievedBaseMinor;

          baseAmountMinor = proceedsBase;
          lines = [
            { accountCode: toAcct.code, description: `${voucherNo} convert ${fromCcy} to ${baseCurrency}`, currencyCode: baseCurrency, debitBaseMinor: proceedsBase, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
            { accountCode: fromAcct.code, description: `${voucherNo} convert out ${fromCcy}`, currencyCode: fromCcy, exchangeRate: outflow.rateStr, debitTxnMinor: 0n, creditTxnMinor: txnMinor, debitBaseMinor: 0n, creditBaseMinor: outflow.relievedBaseMinor, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
          ];

          if (fxDiff > 0n) {
            lines.push({ accountCode: NOMINAL_CODES.FX_REALIZED_GAIN, description: `${voucherNo} FX conversion gain`, currencyCode: baseCurrency, debitBaseMinor: 0n, creditBaseMinor: fxDiff, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso });
          } else if (fxDiff < 0n) {
            lines.push({ accountCode: NOMINAL_CODES.FX_REALIZED_LOSS, description: `${voucherNo} FX conversion loss`, currencyCode: baseCurrency, debitBaseMinor: -fxDiff, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso });
          }
        } else if (fromCcy === toCcy) {
          const digits = CURRENCY_BY_CODE.get(fromCcy)?.minorDigits ?? 2;
          const txnMinor = resolveMoneyMinor(payload.amountMinor, payload.amountMajor, 'transfer', digits);

          if (txnMinor <= 0n) {
            throw new DomainError('Transfer amount must be positive', 400, 'INVALID_AMOUNT');
          }

          const outflow = await resolveForeignBankOutflowTx(tx, {
            organizationId,
            bankAccount: fromAcct,
            paidTxnMinor: txnMinor,
            asOfDate: payload.transferDate,
            currencyCode: fromCcy,
            foreignDigits: digits,
            baseDigits,
            explicitRate: payload.exchangeRate,
          });

          const inflow = await planForeignBankInflowTx(tx, {
            organizationId,
            bankAccount: toAcct,
            inflowTxnMinor: txnMinor,
            inflowBaseMinor: outflow.relievedBaseMinor,
            asOfDate: payload.transferDate,
            currencyCode: fromCcy,
            foreignDigits: digits,
            baseDigits,
          });

          baseAmountMinor = outflow.relievedBaseMinor;
          lines = [
            { accountCode: toAcct.code, description: `${voucherNo} transfer in (${fromCcy})`, currencyCode: fromCcy, exchangeRate: inflow.rateStr, debitTxnMinor: txnMinor, creditTxnMinor: 0n, debitBaseMinor: inflow.bankDebitBaseMinor, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
            { accountCode: fromAcct.code, description: `${voucherNo} transfer out (${fromCcy})`, currencyCode: fromCcy, exchangeRate: outflow.rateStr, debitTxnMinor: 0n, creditTxnMinor: txnMinor, debitBaseMinor: 0n, creditBaseMinor: baseAmountMinor, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
          ];

          if (inflow.realizedFxDiffMinor > 0n) {
            lines.push({ accountCode: NOMINAL_CODES.FX_REALIZED_GAIN, description: `${voucherNo} FX overdraft repayment gain`, currencyCode: baseCurrency, debitBaseMinor: 0n, creditBaseMinor: inflow.realizedFxDiffMinor, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso });
          } else if (inflow.realizedFxDiffMinor < 0n) {
            lines.push({ accountCode: NOMINAL_CODES.FX_REALIZED_LOSS, description: `${voucherNo} FX overdraft repayment loss`, currencyCode: baseCurrency, debitBaseMinor: -inflow.realizedFxDiffMinor, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso });
          }
        } else {
          throw new DomainError(`Direct transfer between ${fromCcy} and ${toCcy} banks is unsupported; route via ${baseCurrency}`, 400, 'CROSS_FOREIGN_TRANSFER_UNSUPPORTED');
        }

        const journal = await postJournalInTx(tx, {
          organizationId, branchId: defaults.branchId, actorId, voucherType: 'TRI', voucherNo,
          entryDate: payload.transferDate, reference: payload.reference ?? voucherNo,
          memo: payload.memo ?? `Transfer ${fromAcct.name} -> ${toAcct.name}`, lines,
        });

        await tx.insert(auditLogs).values({
          organizationId, actorId, eventType: 'post', entityType: 'bank_transfer', entityId: journal.id,
          diffJson: { voucherNo, from: fromAcct.code, to: toAcct.code, fromCcy, toCcy, amountMinor: baseAmountMinor.toString() },
        });

        return { id: journal.id, voucherNo, amountMinor: baseAmountMinor.toString() };
      },
    });

    return { transfer: result, replayed };
  });
}
