import { and, eq } from 'drizzle-orm';
import { lcMachine, transition, type LcStatus } from '@tezaccount/accounting-core';
import { accounts, auditLogs, businessUnits, lettersOfCredit, organizations, supplierBills, suppliers, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import {
  CURRENCY_BY_CODE, minorToNumber, normalizeExchangeRateString, toMinor, type FundLcMarginInput, type OpenLcInput,
} from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { assertDateNotLockedTx } from '../ledger/lock-date.helper.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { buildLcMarginJournalLines, resolveLcOpenAmounts } from './lc-journal.helper.js';

export async function openLetterOfCredit(
  db: TezAccountDb,
  input: OpenLcInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/manufacturing/lcs',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        const currencyCode = payload.currencyCode.toUpperCase();
        const bankCode = payload.bankAccountCode ?? NOMINAL_CODES.CURRENT_BANK;
        const [defaults, [org], [supplier], [bank]] = await Promise.all([
          resolveTenantDefaultsTx(tx, organizationId),
          tx.select({ baseCurrency: organizations.baseCurrency }).from(organizations).where(eq(organizations.id, organizationId)).limit(1),
          tx.select().from(suppliers).where(and(eq(suppliers.id, payload.supplierId), eq(suppliers.organizationId, organizationId))).limit(1),
          tx.select().from(accounts).where(and(eq(accounts.organizationId, organizationId), eq(accounts.code, bankCode))).limit(1),
        ]);

        if (!supplier) {
          throw new NotFoundError('Supplier not found for Letter of Credit');
        }

        if (!bank || !bank.isBankOrCash || bank.status !== 'active') {
          throw new DomainError(`Invalid LC bank account ${bankCode}`, 400, 'INVALID_BANK_NOMINAL');
        }

        const baseCcy = (org?.baseCurrency ?? 'PKR').toUpperCase();

        if (bank.currencyCode.toUpperCase() !== baseCcy) {
          throw new DomainError(`LC bank operations require a ${baseCcy} bank account`, 400, 'LC_BASE_BANK_REQUIRED');
        }

        if (payload.maturityDate < payload.openDate) {
          throw new DomainError('LC maturityDate cannot precede openDate', 400, 'INVALID_DATE_RANGE');
        }

        if (payload.businessUnitId) {
          const [bu] = await tx.select({ id: businessUnits.id }).from(businessUnits).where(and(eq(businessUnits.id, payload.businessUnitId), eq(businessUnits.organizationId, organizationId))).limit(1);

          if (!bu) {
            throw new NotFoundError('Business unit not found in organization');
          }
        }

        if (payload.linkedBillId) {
          const [bill] = await tx.select({ id: supplierBills.id }).from(supplierBills).where(and(eq(supplierBills.id, payload.linkedBillId), eq(supplierBills.organizationId, organizationId), eq(supplierBills.supplierId, supplier.id))).limit(1);

          if (!bill) {
            throw new NotFoundError('Linked supplier bill not found for supplier');
          }
        }

        const { baseDigits, foreignAmountMinor, baseAmountMinor, marginMinor, feesMinor } = resolveLcOpenAmounts({
          baseCurrency: org?.baseCurrency ?? 'PKR',
          currencyCode,
          amountMajor: payload.amountMajor,
          amountMinor: payload.amountMinor,
          exchangeRate: payload.exchangeRate,
          marginDepositMajor: payload.marginDepositMajor,
          bankChargesMajor: payload.bankChargesMajor,
        });
        let journalEntryId: string | null = null;
        let status: LcStatus = 'open';

        if (marginMinor > 0n || feesMinor > 0n) {
          const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'LC');
          const journal = await postJournalInTx(tx, {
            organizationId, branchId: defaults.branchId, actorId, voucherType: 'LC', voucherNo,
            entryDate: payload.openDate, reference: payload.lcNumber,
            memo: `LC Open ${payload.lcNumber} (${supplier.businessName})`,
            lines: buildLcMarginJournalLines({
              lcNumber: payload.lcNumber, date: payload.openDate, supplierId: supplier.id, bankCode: bank.code,
              businessUnitId: payload.businessUnitId, marginMinor, feesMinor,
            }),
          });

          journalEntryId = journal.id;
          status = marginMinor > 0n ? 'margin_funded' : 'open';
        } else {
          await assertDateNotLockedTx(tx, organizationId, actorId, payload.openDate);
        }

        const [lc] = await tx
          .insert(lettersOfCredit)
          .values({
            organizationId,
            lcNumber: payload.lcNumber.toUpperCase(),
            supplierId: supplier.id,
            currencyCode,
            amountMinor: foreignAmountMinor,
            exchangeRate: normalizeExchangeRateString(payload.exchangeRate),
            baseAmountMinor,
            marginDepositMinor: marginMinor,
            bankChargesMinor: feesMinor,
            bankAccountId: bank.id,
            businessUnitId: payload.businessUnitId ?? null,
            linkedBillId: payload.linkedBillId ?? null,
            shipmentRef: payload.shipmentRef?.trim() || null,
            openDate: payload.openDate,
            maturityDate: payload.maturityDate,
            status,
            journalEntryId,
            notes: payload.notes ?? null,
          })
          .returning();

        if (!lc) {
          throw new DomainError('Failed to create Letter of Credit', 500, 'LC_CREATE_FAILED');
        }

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'create',
          entityType: 'letter_of_credit',
          entityId: lc.id,
          diffJson: { lcNumber: lc.lcNumber, currencyCode, baseAmountMinor: baseAmountMinor.toString(), status },
        });

        return {
          id: lc.id,
          lcNumber: lc.lcNumber,
          status: lc.status,
          baseAmount: minorToNumber(baseAmountMinor, baseDigits),
          marginDeposit: minorToNumber(marginMinor, baseDigits),
        };
      },
    });

    return { lc: result, replayed };
  });
}

export async function fundLcMargin(
  db: TezAccountDb,
  input: FundLcMarginInput & { organizationId: string; lcId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, lcId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId, scope: 'POST:/api/manufacturing/lcs/fund-margin', idempotencyKey,
      requestPayload: { lcId, ...payload }, statusCode: 200,
      execute: async () => {
        const [lc] = await tx.select().from(lettersOfCredit)
          .where(and(eq(lettersOfCredit.id, lcId), eq(lettersOfCredit.organizationId, organizationId))).for('update');

        if (!lc) {
          throw new NotFoundError('Letter of Credit not found');
        }

        const nextState = transition(lcMachine, lc.status as LcStatus, 'FUND_MARGIN', {}).to;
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
          throw new DomainError(`LC margin funding requires a ${baseCcy} bank account`, 400, 'LC_BASE_BANK_REQUIRED');
        }

        const baseDigits = CURRENCY_BY_CODE.get(baseCcy)?.minorDigits ?? 2;
        const addMargin = toMinor(payload.marginDepositMajor, baseDigits);
        const addFees = payload.bankChargesMajor !== undefined ? toMinor(payload.bankChargesMajor, baseDigits) : 0n;
        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'LC', payload.date);
        const journal = await postJournalInTx(tx, {
          organizationId, branchId: defaults.branchId, actorId, voucherType: 'LC', voucherNo,
          entryDate: payload.date, reference: lc.lcNumber, memo: payload.notes ?? `LC Margin ${lc.lcNumber}`,
          lines: buildLcMarginJournalLines({
            lcNumber: lc.lcNumber, date: payload.date, supplierId: lc.supplierId, bankCode: bank.code,
            businessUnitId: lc.businessUnitId ?? undefined, marginMinor: addMargin, feesMinor: addFees,
          }),
        });

        await tx.update(lettersOfCredit).set({
          status: nextState,
          marginDepositMinor: lc.marginDepositMinor + addMargin,
          bankChargesMinor: lc.bankChargesMinor + addFees,
          journalEntryId: lc.journalEntryId ?? journal.id,
        }).where(eq(lettersOfCredit.id, lc.id));

        return { id: lc.id, lcNumber: lc.lcNumber, status: nextState, marginDeposit: minorToNumber(lc.marginDepositMinor + addMargin, baseDigits) };
      },
    });

    return { lc: result, replayed };
  });
}
