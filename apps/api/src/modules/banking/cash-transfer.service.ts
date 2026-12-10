import { and, asc, eq, inArray } from 'drizzle-orm';
import { computeForeignBankRelief, convertTxnToBaseMinor, type JournalLineInput } from '@tallymatic/accounting-core';
import { accounts, auditLogs, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import {
  CURRENCY_BY_CODE, FX_RATE_SCALE, formatExchangeRateScaled,
  type ExchangeRateScaled, type PostBankTransferInput, type PostCashVoucherInput,
} from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { queryForeignBankPoolTx, resolveEffectiveExchangeRateTx, resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { ensureDefaultCoaAccountsTx } from '../ledger/ensure-extended-coa.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES, QUICK_EXPENSE_CODES } from '../ledger/nominal-codes.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';

export async function postBankTransfer(
  db: TallymaticDb,
  input: PostBankTransferInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId, scope: 'POST:/api/banking/transfers', idempotencyKey, requestPayload: payload, statusCode: 201,
      execute: async () => {
        if (payload.fromAccountCode === payload.toAccountCode) {
          throw new DomainError('Source and destination accounts must differ', 400, 'SAME_TRANSFER_ACCOUNT');
        }

        const [defaults, { baseCurrency, baseDigits }, acctRows] = await Promise.all([
          resolveTenantDefaultsTx(tx, organizationId),
          resolveOrgBaseCurrencyTx(tx, organizationId),
          tx.select().from(accounts)
            .where(and(eq(accounts.organizationId, organizationId), inArray(accounts.code, [payload.fromAccountCode, payload.toAccountCode])))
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
        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'TRI');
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
          lines = [
            { accountCode: toAcct.code, description: `${voucherNo} fund ${toCcy} bank`, currencyCode: toCcy, exchangeRate: fx.rateStr, debitTxnMinor: txnMinor, creditTxnMinor: 0n, debitBaseMinor: baseAmountMinor, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
            { accountCode: fromAcct.code, description: `${voucherNo} transfer to ${toAcct.code}`, currencyCode: baseCurrency, debitBaseMinor: 0n, creditBaseMinor: baseAmountMinor, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
          ];
        } else if (fromCcy !== baseCurrency && toCcy === baseCurrency) {
          const fx = await resolveEffectiveExchangeRateTx(tx, { organizationId, currencyCode: fromCcy, asOfDate: payload.transferDate, explicitRate: payload.exchangeRate });
          const txnMinor = resolveMoneyMinor(payload.amountMinor, payload.amountMajor, 'transfer', fx.foreignDigits);

          if (txnMinor <= 0n) {
            throw new DomainError('Transfer amount must be positive', 400, 'INVALID_AMOUNT');
          }

          const pool = await queryForeignBankPoolTx(tx, organizationId, fromAcct.id);

          if (!fromAcct.allowOverdraft && pool.balanceTxnMinor < txnMinor) {
            throw new DomainError(`Insufficient ${fromCcy} balance in ${fromAcct.code}`, 400, 'INSUFFICIENT_CASH_BALANCE');
          }

          const relief = computeForeignBankRelief({ paidTxnMinor: txnMinor, bankBalanceTxnMinor: pool.balanceTxnMinor, bankBalanceBaseMinor: pool.balanceBaseMinor });
          const proceedsBase = convertTxnToBaseMinor(txnMinor, fx.rateStr, fx.foreignDigits, baseDigits);
          const fxDiff = proceedsBase - relief.relievedBaseMinor;

          baseAmountMinor = proceedsBase;
          lines = [
            { accountCode: toAcct.code, description: `${voucherNo} convert ${fromCcy} to ${baseCurrency}`, currencyCode: baseCurrency, debitBaseMinor: proceedsBase, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
            { accountCode: fromAcct.code, description: `${voucherNo} convert out ${fromCcy}`, currencyCode: fromCcy, exchangeRate: fx.rateStr, debitTxnMinor: 0n, creditTxnMinor: txnMinor, debitBaseMinor: 0n, creditBaseMinor: relief.relievedBaseMinor, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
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

          const pool = await queryForeignBankPoolTx(tx, organizationId, fromAcct.id);

          if (!fromAcct.allowOverdraft && pool.balanceTxnMinor < txnMinor) {
            throw new DomainError(`Insufficient ${fromCcy} balance in ${fromAcct.code}`, 400, 'INSUFFICIENT_CASH_BALANCE');
          }

          const relief = computeForeignBankRelief({ paidTxnMinor: txnMinor, bankBalanceTxnMinor: pool.balanceTxnMinor, bankBalanceBaseMinor: pool.balanceBaseMinor });
          const avgScale = (relief.relievedBaseMinor * FX_RATE_SCALE + txnMinor / 2n) / txnMinor;
          const rateStr = formatExchangeRateScaled((avgScale > 0n ? avgScale : FX_RATE_SCALE) as ExchangeRateScaled);

          baseAmountMinor = relief.relievedBaseMinor;
          lines = [
            { accountCode: toAcct.code, description: `${voucherNo} transfer in (${fromCcy})`, currencyCode: fromCcy, exchangeRate: rateStr, debitTxnMinor: txnMinor, creditTxnMinor: 0n, debitBaseMinor: baseAmountMinor, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
            { accountCode: fromAcct.code, description: `${voucherNo} transfer out (${fromCcy})`, currencyCode: fromCcy, exchangeRate: rateStr, debitTxnMinor: 0n, creditTxnMinor: txnMinor, debitBaseMinor: 0n, creditBaseMinor: baseAmountMinor, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
          ];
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

export async function postCashVoucher(
  db: TallymaticDb,
  input: PostCashVoucherInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId, scope: 'POST:/api/banking/vouchers', idempotencyKey, requestPayload: payload, statusCode: 201,
      execute: async () => {
        const amountMinor = resolveMoneyMinor(payload.amountMinor, payload.amountMajor, 'voucher');

        if (amountMinor <= 0n) {
          throw new DomainError('Voucher amount must be positive', 400, 'INVALID_AMOUNT');
        }

        const [defaults, { baseCurrency }] = await Promise.all([
          resolveTenantDefaultsTx(tx, organizationId),
          resolveOrgBaseCurrencyTx(tx, organizationId),
        ]);

        if (payload.docType === 'EP' && QUICK_EXPENSE_CODES.includes(payload.offsetAccountCode)) {
          await ensureDefaultCoaAccountsTx(tx, organizationId, [payload.offsetAccountCode]);
        }

        const [[bankAcct], [offsetAcct]] = await Promise.all([
          tx.select().from(accounts).where(and(eq(accounts.organizationId, organizationId), eq(accounts.code, payload.bankAccountCode))).limit(1),
          tx.select().from(accounts).where(and(eq(accounts.organizationId, organizationId), eq(accounts.code, payload.offsetAccountCode))).limit(1),
        ]);

        if (!bankAcct || !bankAcct.isBankOrCash || bankAcct.status !== 'active' || !bankAcct.allowPaymentReceipt) {
          throw new DomainError(`Invalid cash/bank account ${payload.bankAccountCode}`, 400, 'INVALID_BANK_NOMINAL');
        }

        if (bankAcct.currencyCode.toUpperCase() !== baseCurrency) {
          throw new DomainError(`Cash vouchers require a ${baseCurrency} account; use Bank Transfer or Supplier Bill/Payment for ${bankAcct.currencyCode}`, 400, 'FOREIGN_BANK_VOUCHER_UNSUPPORTED');
        }

        if (!offsetAcct || offsetAcct.status !== 'active' || offsetAcct.isControlAccount) {
          throw new DomainError(`Invalid offset nominal ${payload.offsetAccountCode}`, 400, 'INVALID_OFFSET_NOMINAL');
        }

        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, payload.docType);
        const settledIso = `${payload.voucherDate}T00:00:00.000Z`;
        const isExpense = payload.docType === 'EP';
        const journal = await postJournalInTx(tx, {
          organizationId, branchId: defaults.branchId, actorId, voucherType: payload.docType, voucherNo,
          entryDate: payload.voucherDate, reference: payload.reference ?? voucherNo, memo: payload.memo,
          lines: [
            { accountCode: isExpense ? offsetAcct.code : bankAcct.code, description: payload.memo, debitBaseMinor: amountMinor, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
            { accountCode: isExpense ? bankAcct.code : offsetAcct.code, description: payload.memo, debitBaseMinor: 0n, creditBaseMinor: amountMinor, businessUnitId: payload.businessUnitId, cashSettledAt: settledIso },
          ],
        });

        await tx.insert(auditLogs).values({
          organizationId, actorId, eventType: 'post', entityType: 'cash_voucher', entityId: journal.id,
          diffJson: { voucherNo, docType: payload.docType, amountMinor: amountMinor.toString() },
        });

        return { id: journal.id, voucherNo, docType: payload.docType, amountMinor: amountMinor.toString() };
      },
    });

    return { voucher: result, replayed };
  });
}
