import { and, asc, desc, eq, inArray, lte } from 'drizzle-orm';
import {
  accounts, auditLogs, bankReconciliations, journalEntries, journalLines, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { CURRENCY_BY_CODE, minorToNumber, toMinor, type CreateBankReconciliationInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { BANK_VOUCHER_LABELS } from './bank-activity.query.js';

function parseSignedMinor(raw: string, digits = 2): bigint {
  const trimmed = raw.trim();
  const isNeg = trimmed.startsWith('-');
  const abs = toMinor(isNeg ? trimmed.slice(1) : trimmed, digits);

  return isNeg ? -abs : abs;
}

export async function getBankReconciliationWorkspace(
  db: TezAccountDb,
  params: { organizationId: string; bankAccountId: string; asOfDate?: string }
) {
  const cutoff = params.asOfDate ?? todayIsoDate();

  return withTenantTx(
    db,
    params.organizationId,
    async (tx) => {
      const [{ baseCurrency }, [acct], priorRecs, postedLines] = await Promise.all([
        resolveOrgBaseCurrencyTx(tx, params.organizationId),
        tx.select().from(accounts)
          .where(and(eq(accounts.id, params.bankAccountId), eq(accounts.organizationId, params.organizationId))).limit(1),
        tx.select().from(bankReconciliations)
          .where(and(eq(bankReconciliations.bankAccountId, params.bankAccountId), eq(bankReconciliations.organizationId, params.organizationId),
            lte(bankReconciliations.statementDate, cutoff)))
          .orderBy(desc(bankReconciliations.statementDate), desc(bankReconciliations.createdAt), desc(bankReconciliations.id)),
        tx.select({
          id: journalLines.id, entryDate: journalEntries.entryDate, voucherType: journalEntries.voucherType,
          voucherNo: journalEntries.voucherNo, reference: journalEntries.reference, description: journalLines.description,
          memo: journalEntries.memo, debitBaseMinor: journalLines.debitBaseMinor, creditBaseMinor: journalLines.creditBaseMinor,
          debitTxnMinor: journalLines.debitTxnMinor, creditTxnMinor: journalLines.creditTxnMinor,
        })
          .from(journalLines)
          .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
          .where(and(eq(journalLines.accountId, params.bankAccountId), inArray(journalEntries.status, ['posted', 'reversed']), lte(journalEntries.entryDate, cutoff)))
          .orderBy(asc(journalEntries.entryDate), asc(journalEntries.createdAt), asc(journalLines.id)),
      ]);

      if (!acct || !acct.isBankOrCash) {
        throw new NotFoundError('Bank or cash account not found');
      }

      const acctCcy = acct.currencyCode.toUpperCase();
      const isForeign = acctCcy !== baseCurrency;
      const digits = CURRENCY_BY_CODE.get(acctCcy)?.minorDigits ?? 2;
      const reconciledSet = new Set(priorRecs.flatMap((r) => r.reconciledLineIds ?? []));
      let bookMinor = 0n;
      let clearedPriorMinor = 0n;
      const unreconciledLines = [];

      for (const l of postedLines) {
        if (isForeign && l.debitTxnMinor === 0n && l.creditTxnMinor === 0n) {
          continue;
        }

        const moneyInMinor = isForeign ? l.debitTxnMinor : l.debitBaseMinor;
        const moneyOutMinor = isForeign ? l.creditTxnMinor : l.creditBaseMinor;
        const net = moneyInMinor - moneyOutMinor;

        bookMinor += net;

        if (reconciledSet.has(l.id)) {
          clearedPriorMinor += net;
        } else {
          unreconciledLines.push({
            id: l.id, entryDate: l.entryDate, voucherType: l.voucherType,
            typeLabel: BANK_VOUCHER_LABELS[l.voucherType] ?? l.voucherType, voucherNo: l.voucherNo,
            reference: l.reference ?? '', description: l.description || l.memo || '',
            netMinor: net.toString(), moneyInMinor: moneyInMinor.toString(), moneyOutMinor: moneyOutMinor.toString(),
            moneyIn: minorToNumber(moneyInMinor, digits), moneyOut: minorToNumber(moneyOutMinor, digits), netAmount: minorToNumber(net, digits),
          });
        }
      }

      return {
        asOfDate: cutoff, minorDigits: digits, bookMinor: bookMinor.toString(), priorReconciledMinor: clearedPriorMinor.toString(),
        account: { id: acct.id, code: acct.code, name: acct.name, currencyCode: acctCcy },
        bookBalance: minorToNumber(bookMinor, digits),
        priorReconciledBalance: minorToNumber(clearedPriorMinor, digits),
        unreconciledLines,
        history: priorRecs.map((r) => ({
          id: r.id,
          statementDate: r.statementDate,
          currencyCode: r.currencyCode,
          statementMinor: (isForeign ? r.statementBalanceTxnMinor : r.statementBalanceMinor).toString(),
          differenceMinor: (isForeign ? r.differenceTxnMinor : r.differenceMinor).toString(),
          statementBalance: minorToNumber(isForeign ? r.statementBalanceTxnMinor : r.statementBalanceMinor, digits),
          bookBalance: minorToNumber(isForeign ? r.bookBalanceTxnMinor : r.bookBalanceMinor, digits),
          difference: minorToNumber(isForeign ? r.differenceTxnMinor : r.differenceMinor, digits),
          matchedCount: r.reconciledLineIds.length,
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

export async function saveBankReconciliation(
  db: TezAccountDb,
  input: CreateBankReconciliationInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId, scope: 'POST:/api/banking/reconciliations', idempotencyKey, requestPayload: payload, statusCode: 201,
      execute: async () => {
        /* Lock bank account row to serialize concurrent reconciliations */
        const [{ baseCurrency }, [acct]] = await Promise.all([
          resolveOrgBaseCurrencyTx(tx, organizationId),
          tx.select().from(accounts).where(and(eq(accounts.id, payload.bankAccountId), eq(accounts.organizationId, organizationId))).for('update'),
        ]);

        if (!acct || !acct.isBankOrCash) {
          throw new NotFoundError('Bank or cash account not found');
        }

        const acctCcy = acct.currencyCode.toUpperCase();
        const isForeign = acctCcy !== baseCurrency;
        const digits = CURRENCY_BY_CODE.get(acctCcy)?.minorDigits ?? 2;
        const [priorRecs, postedLines] = await Promise.all([
          tx.select().from(bankReconciliations)
            .where(and(eq(bankReconciliations.bankAccountId, payload.bankAccountId), eq(bankReconciliations.organizationId, organizationId)))
            .orderBy(desc(bankReconciliations.statementDate), desc(bankReconciliations.createdAt), desc(bankReconciliations.id)),
          tx.select({
            id: journalLines.id, debitBaseMinor: journalLines.debitBaseMinor, creditBaseMinor: journalLines.creditBaseMinor,
            debitTxnMinor: journalLines.debitTxnMinor, creditTxnMinor: journalLines.creditTxnMinor,
          })
            .from(journalLines)
            .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
            .where(and(eq(journalLines.accountId, payload.bankAccountId), inArray(journalEntries.status, ['posted', 'reversed']), lte(journalEntries.entryDate, payload.statementDate))),
        ]);
        const latestPriorDate = priorRecs[0]?.statementDate;

        if (latestPriorDate && payload.statementDate < latestPriorDate) {
          throw new DomainError(`Statement date cannot precede the latest saved reconciliation (${latestPriorDate})`, 400, 'RECONCILE_DATE_BACKDATED');
        }

        const eligibleLines = isForeign ? postedLines.filter((l) => l.debitTxnMinor !== 0n || l.creditTxnMinor !== 0n) : postedLines;
        const alreadyCleared = new Set(priorRecs.flatMap((r) => r.reconciledLineIds ?? []));
        const lineById = new Map(eligibleLines.map((l) => [l.id, l]));
        const uniqueSelected = [...new Set(payload.reconciledLineIds)];

        for (const id of uniqueSelected) {
          if (!lineById.has(id)) {
            throw new DomainError('Selected entry does not belong to this bank account on or before statement date', 400, 'INVALID_RECONCILE_LINE');
          }

          if (alreadyCleared.has(id)) {
            throw new DomainError('One or more selected entries were already reconciled', 400, 'ALREADY_RECONCILED');
          }
        }

        const bookBalanceBaseMinor = postedLines.reduce((s, l) => s + l.debitBaseMinor - l.creditBaseMinor, 0n);
        const bookBalanceTxnMinor = eligibleLines.reduce((s, l) => s + (isForeign ? l.debitTxnMinor - l.creditTxnMinor : l.debitBaseMinor - l.creditBaseMinor), 0n);
        const priorTxnMinor = eligibleLines
          .filter((l) => alreadyCleared.has(l.id))
          .reduce((s, l) => s + (isForeign ? l.debitTxnMinor - l.creditTxnMinor : l.debitBaseMinor - l.creditBaseMinor), 0n);
        const newlyMatchedTxnMinor = uniqueSelected.reduce((s, id) => {
          const row = lineById.get(id);

          if (!row) {
            return s;
          }

          return s + (isForeign ? row.debitTxnMinor - row.creditTxnMinor : row.debitBaseMinor - row.creditBaseMinor);
        }, 0n);

        if ((payload.statementBalanceMajor.split('.')[1]?.length ?? 0) > digits) {
          throw new DomainError('Statement balance exceeds currency precision', 400, 'INVALID_STATEMENT_PRECISION');
        }

        const statementBalanceTxnMinor = parseSignedMinor(payload.statementBalanceMajor, digits);
        const differenceTxnMinor = statementBalanceTxnMinor - (priorTxnMinor + newlyMatchedTxnMinor);
        const [saved] = await tx.insert(bankReconciliations).values({
          organizationId, bankAccountId: acct.id, statementDate: payload.statementDate, currencyCode: acctCcy,
          statementBalanceTxnMinor, bookBalanceTxnMinor, differenceTxnMinor,
          statementBalanceMinor: isForeign ? bookBalanceBaseMinor : statementBalanceTxnMinor,
          bookBalanceMinor: bookBalanceBaseMinor,
          differenceMinor: isForeign ? 0n : differenceTxnMinor,
          reconciledLineIds: uniqueSelected,
        }).returning();

        if (!saved) {
          throw new DomainError('Failed to save bank reconciliation', 500, 'RECONCILE_SAVE_FAILED');
        }

        await tx.insert(auditLogs).values({
          organizationId, actorId, eventType: 'post', entityType: 'bank_reconciliation', entityId: saved.id,
          diffJson: { bankAccount: acct.name, currencyCode: acctCcy, statementDate: payload.statementDate, matchedCount: uniqueSelected.length, differenceTxnMinor: differenceTxnMinor.toString() },
        });

        return {
          id: saved.id,
          statementDate: saved.statementDate,
          currencyCode: acctCcy,
          statementBalance: minorToNumber(saved.statementBalanceTxnMinor, digits),
          bookBalance: minorToNumber(saved.bookBalanceTxnMinor, digits),
          difference: minorToNumber(saved.differenceTxnMinor, digits),
          matchedCount: uniqueSelected.length,
        };
      },
    });

    return { reconciliation: result, replayed };
  });
}
