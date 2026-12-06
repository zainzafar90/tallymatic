import { and, eq } from 'drizzle-orm';
import { computeLcSettlement, lcMachine, transition, type LcStatus } from '@tallymatic/accounting-core';
import { accounts, auditLogs, lettersOfCredit, organizations, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import {
  CURRENCY_BY_CODE,
  minorToNumber,
  toMinor,
  type CancelLcInput,
  type SettleLcInput,
  type UtilizeLcInput,
} from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { buildLcSettlementJournalLines } from './lc-journal.helper.js';

export async function utilizeLc(
  db: TallymaticDb,
  input: UtilizeLcInput & { organizationId: string; lcId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [lc] = await tx
      .select()
      .from(lettersOfCredit)
      .where(and(eq(lettersOfCredit.id, input.lcId), eq(lettersOfCredit.organizationId, input.organizationId)))
      .for('update');

    if (!lc) {
      throw new NotFoundError('Letter of Credit not found');
    }

    const nextState = transition(lcMachine, lc.status as LcStatus, 'UTILIZE', {}).to;
    const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
    const voucherNo = await nextDocumentNumberTx(tx, input.organizationId, defaults.branchId, 'LC');

    await postJournalInTx(tx, {
      organizationId: input.organizationId,
      branchId: defaults.branchId,
      actorId: input.actorId,
      voucherType: 'LC',
      voucherNo,
      entryDate: input.date,
      reference: lc.lcNumber,
      memo: input.notes ?? `LC Document Acceptance ${lc.lcNumber}`,
      lines: [
        { accountCode: NOMINAL_CODES.TRADE_CREDITORS, description: `${lc.lcNumber} reclassify AP`, debitBaseMinor: lc.baseAmountMinor, creditBaseMinor: 0n, businessUnitId: lc.businessUnitId ?? undefined, partyType: 'supplier', partyId: lc.supplierId },
        { accountCode: NOMINAL_CODES.LC_LIABILITY, description: `${lc.lcNumber} LC liability`, debitBaseMinor: 0n, creditBaseMinor: lc.baseAmountMinor, businessUnitId: lc.businessUnitId ?? undefined, partyType: 'supplier', partyId: lc.supplierId },
      ],
    });

    await tx
      .update(lettersOfCredit)
      .set({ status: nextState, linkedBillId: input.linkedBillId ?? lc.linkedBillId })
      .where(eq(lettersOfCredit.id, lc.id));

    return { lc: { id: lc.id, lcNumber: lc.lcNumber, status: nextState } };
  });
}

export async function settleLc(
  db: TallymaticDb,
  input: SettleLcInput & { organizationId: string; lcId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [lc] = await tx
      .select()
      .from(lettersOfCredit)
      .where(and(eq(lettersOfCredit.id, input.lcId), eq(lettersOfCredit.organizationId, input.organizationId)))
      .for('update');

    if (!lc) {
      throw new NotFoundError('Letter of Credit not found');
    }

    const bankCode = input.bankAccountCode ?? NOMINAL_CODES.CURRENT_BANK;
    const [defaults, [org], [bank]] = await Promise.all([
      resolveTenantDefaultsTx(tx, input.organizationId),
      tx.select({ baseCurrency: organizations.baseCurrency }).from(organizations).where(eq(organizations.id, input.organizationId)).limit(1),
      tx.select().from(accounts).where(and(eq(accounts.organizationId, input.organizationId), eq(accounts.code, bankCode))).limit(1),
    ]);

    if (!bank || !bank.isBankOrCash || bank.status !== 'active') {
      throw new DomainError(`Invalid bank account ${bankCode}`, 400, 'INVALID_BANK_NOMINAL');
    }

    const baseDigits = CURRENCY_BY_CODE.get((org?.baseCurrency ?? 'PKR').toUpperCase())?.minorDigits ?? 2;
    const foreignDigits = CURRENCY_BY_CODE.get(lc.currencyCode.toUpperCase())?.minorDigits ?? 2;
    const feesMinor = input.bankChargesMajor !== undefined ? toMinor(input.bankChargesMajor, baseDigits) : 0n;
    const calc = computeLcSettlement({
      foreignAmountMinor: lc.amountMinor,
      bookedBaseMinor: lc.baseAmountMinor,
      marginDepositMinor: lc.marginDepositMinor,
      settlementRate: input.settlementRate,
      bankChargesMinor: feesMinor,
      foreignMinorDigits: foreignDigits,
      baseMinorDigits: baseDigits,
    });
    const liabilityCode = lc.status === 'utilized' ? NOMINAL_CODES.LC_LIABILITY : NOMINAL_CODES.TRADE_CREDITORS;
    const voucherNo = await nextDocumentNumberTx(tx, input.organizationId, defaults.branchId, 'LC');
    const journal = await postJournalInTx(tx, {
      organizationId: input.organizationId,
      branchId: defaults.branchId,
      actorId: input.actorId,
      voucherType: 'LC',
      voucherNo,
      entryDate: input.settledDate,
      reference: lc.lcNumber,
      memo: input.notes ?? `LC Settlement ${lc.lcNumber} @ ${input.settlementRate}`,
      lines: buildLcSettlementJournalLines({
        lcNumber: lc.lcNumber,
        settledDate: input.settledDate,
        supplierId: lc.supplierId,
        bankCode: bank.code,
        liabilityCode,
        businessUnitId: lc.businessUnitId ?? undefined,
        bookedBaseMinor: lc.baseAmountMinor,
        marginDepositMinor: lc.marginDepositMinor,
        calc,
      }),
    });
    const nextState = transition(lcMachine, lc.status as LcStatus, 'SETTLE', { hasSettlementJournal: true }).to;

    await tx
      .update(lettersOfCredit)
      .set({
        status: nextState,
        settledDate: input.settledDate,
        settlementRate: input.settlementRate.toFixed(8),
        settlementBaseMinor: calc.settlementBaseMinor,
        settlementJournalEntryId: journal.id,
        bankChargesMinor: lc.bankChargesMinor + feesMinor,
      })
      .where(eq(lettersOfCredit.id, lc.id));

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'settle',
      entityType: 'letter_of_credit',
      entityId: lc.id,
      diffJson: { lcNumber: lc.lcNumber, settlementRate: input.settlementRate, netBankOutflow: minorToNumber(calc.netBankOutflowMinor) },
    });

    return {
      lc: {
        id: lc.id,
        lcNumber: lc.lcNumber,
        status: nextState,
        settlementBase: minorToNumber(calc.settlementBaseMinor, baseDigits),
        fxGain: minorToNumber(calc.fxGainMinor, baseDigits),
        fxLoss: minorToNumber(calc.fxLossMinor, baseDigits),
        netBankOutflow: minorToNumber(calc.netBankOutflowMinor, baseDigits),
      },
    };
  });
}

export async function cancelLc(
  db: TallymaticDb,
  input: CancelLcInput & { organizationId: string; lcId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [lc] = await tx
      .select()
      .from(lettersOfCredit)
      .where(and(eq(lettersOfCredit.id, input.lcId), eq(lettersOfCredit.organizationId, input.organizationId)))
      .for('update');

    if (!lc) {
      throw new NotFoundError('Letter of Credit not found');
    }

    const nextState = transition(lcMachine, lc.status as LcStatus, 'CANCEL', {}).to;

    if (lc.marginDepositMinor > 0n) {
      const bankCode = input.bankAccountCode ?? NOMINAL_CODES.CURRENT_BANK;
      const [defaults, [bank]] = await Promise.all([
        resolveTenantDefaultsTx(tx, input.organizationId),
        tx.select().from(accounts).where(and(eq(accounts.organizationId, input.organizationId), eq(accounts.code, bankCode))).limit(1),
      ]);

      if (!bank || !bank.isBankOrCash || bank.status !== 'active') {
        throw new DomainError(`Invalid bank account ${bankCode}`, 400, 'INVALID_BANK_NOMINAL');
      }

      const voucherNo = await nextDocumentNumberTx(tx, input.organizationId, defaults.branchId, 'LC');

      await postJournalInTx(tx, {
        organizationId: input.organizationId,
        branchId: defaults.branchId,
        actorId: input.actorId,
        voucherType: 'LC',
        voucherNo,
        entryDate: input.cancelDate,
        reference: lc.lcNumber,
        memo: `LC Cancel ${lc.lcNumber}: ${input.reason}`,
        lines: [
          { accountCode: bank.code, description: `${lc.lcNumber} margin refund`, debitBaseMinor: lc.marginDepositMinor, creditBaseMinor: 0n, businessUnitId: lc.businessUnitId ?? undefined, cashSettledAt: `${input.cancelDate}T00:00:00.000Z` },
          { accountCode: NOMINAL_CODES.LC_MARGIN_DEPOSIT, description: `${lc.lcNumber} release margin`, debitBaseMinor: 0n, creditBaseMinor: lc.marginDepositMinor, businessUnitId: lc.businessUnitId ?? undefined, partyType: 'supplier', partyId: lc.supplierId },
        ],
      });
    }

    await tx.update(lettersOfCredit).set({ status: nextState, notes: input.reason }).where(eq(lettersOfCredit.id, lc.id));

    return { lc: { id: lc.id, lcNumber: lc.lcNumber, status: nextState } };
  });
}
