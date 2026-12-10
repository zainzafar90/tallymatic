import { and, asc, eq } from 'drizzle-orm';
import {
  computeLcSettlement, computeSettlementFxPlug, lcMachine, splitForeignSlicesToBase,
  transition, transitionInvoiceSettlement, type LcStatus,
} from '@tallymatic/accounting-core';
import {
  accounts, auditLogs, invoiceUnitSlices, lettersOfCredit, organizations, supplierBills, withTenantTx, type TallymaticDb,
} from '@tallymatic/db';
import {
  CURRENCY_BY_CODE, minorToNumber, normalizeExchangeRateString, toMinor,
  type SettleLcInput, type UtilizeLcInput,
} from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { buildLcSettlementJournalLines } from './lc-journal.helper.js';

export { cancelLc } from './lc-cancel.service.js';

export async function utilizeLc(
  db: TallymaticDb,
  input: UtilizeLcInput & { organizationId: string; lcId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [lc] = await tx.select().from(lettersOfCredit)
      .where(and(eq(lettersOfCredit.id, input.lcId), eq(lettersOfCredit.organizationId, input.organizationId))).for('update');

    if (!lc) {
      throw new NotFoundError('Letter of Credit not found');
    }

    const nextState = transition(lcMachine, lc.status as LcStatus, 'UTILIZE', {}).to;
    const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
    const linkedBillId = input.linkedBillId ?? lc.linkedBillId;
    let reclassBaseMinor = lc.baseAmountMinor;
    let reclassRate = lc.exchangeRate;

    if (linkedBillId) {
      const [bill] = await tx.select().from(supplierBills)
        .where(and(eq(supplierBills.id, linkedBillId), eq(supplierBills.organizationId, input.organizationId), eq(supplierBills.supplierId, lc.supplierId)))
        .for('update');

      if (!bill || bill.status === 'voided') {
        throw new NotFoundError('Linked supplier bill not found for LC utilization');
      }

      if (bill.currencyCode.toUpperCase() !== lc.currencyCode.toUpperCase()) {
        throw new DomainError(
          `LC currency (${lc.currencyCode}) must match linked supplier bill currency (${bill.currencyCode})`,
          400,
          'LC_BILL_CURRENCY_MISMATCH'
        );
      }

      const billRemTxn = bill.balanceDueTxnMinor > 0n ? bill.balanceDueTxnMinor : bill.balanceDueMinor;

      if (lc.amountMinor > billRemTxn) {
        throw new DomainError('LC amount exceeds linked supplier bill remaining balance', 400, 'LC_EXCEEDS_BILL_BALANCE');
      }

      const plug = computeSettlementFxPlug({
        settledTxnMinor: lc.amountMinor,
        remainingTxnMinor: billRemTxn,
        remainingBaseMinor: bill.balanceDueMinor,
        settlementBaseMinor: bill.balanceDueMinor,
      });

      reclassBaseMinor = plug.carryingRelievedBaseMinor;
      reclassRate = bill.exchangeRate;
      const slices = await tx.select().from(invoiceUnitSlices)
        .where(and(eq(invoiceUnitSlices.organizationId, input.organizationId), eq(invoiceUnitSlices.documentType, 'VI'), eq(invoiceUnitSlices.documentId, bill.id)))
        .orderBy(asc(invoiceUnitSlices.id)).for('update');
      const openSlices = slices.filter((s) => s.remainingTxnMinor > 0n || s.remainingAmountMinor > 0n);

      if (openSlices.length > 0) {
        const txnSplit = splitForeignSlicesToBase(openSlices.map((s) => ({ id: s.id, txnMinor: s.remainingTxnMinor > 0n ? s.remainingTxnMinor : s.remainingAmountMinor })), lc.amountMinor);
        const baseSplit = new Map(splitForeignSlicesToBase(txnSplit.map((r) => ({ id: r.id, txnMinor: r.baseMinor })), reclassBaseMinor).map((r) => [r.id, r.baseMinor]));

        for (const item of txnSplit) {
          const sl = openSlices.find((s) => s.id === item.id);
          const baseUsed = baseSplit.get(item.id) ?? 0n;

          if (sl) {
            const remTxn = sl.remainingTxnMinor > 0n ? sl.remainingTxnMinor - item.baseMinor : 0n;
            const remBase = remTxn === 0n && lc.amountMinor === billRemTxn ? 0n : sl.remainingAmountMinor - baseUsed;

            await tx.update(invoiceUnitSlices).set({
              paidTxnMinor: sl.paidTxnMinor + item.baseMinor,
              remainingTxnMinor: remTxn,
              paidAmountMinor: sl.paidAmountMinor + (sl.remainingAmountMinor - remBase),
              remainingAmountMinor: remBase,
              updatedAt: new Date(),
            }).where(eq(invoiceUnitSlices.id, sl.id));
          }
        }
      }

      const nextPaidTxn = bill.paidTxnMinor + lc.amountMinor;
      const nextBalTxn = billRemTxn - lc.amountMinor;
      const nextPaidBase = bill.paidMinor + reclassBaseMinor;
      const nextBalBase = bill.balanceDueMinor - reclassBaseMinor;
      const nextBillStatus = transitionInvoiceSettlement(bill.status, { balanceDueMinor: nextBalBase, paidMinor: nextPaidBase, creditedMinor: 0n });

      await tx.update(supplierBills)
        .set({ paidTxnMinor: nextPaidTxn, balanceDueTxnMinor: nextBalTxn, paidMinor: nextPaidBase, balanceDueMinor: nextBalBase, status: nextBillStatus })
        .where(eq(supplierBills.id, bill.id));
    }

    const voucherNo = await nextDocumentNumberTx(tx, input.organizationId, defaults.branchId, 'LC');

    await postJournalInTx(tx, {
      organizationId: input.organizationId, branchId: defaults.branchId, actorId: input.actorId, voucherType: 'LC', voucherNo,
      entryDate: input.date, reference: lc.lcNumber, memo: input.notes ?? `LC Document Acceptance ${lc.lcNumber}`,
      lines: [
        { accountCode: NOMINAL_CODES.TRADE_CREDITORS, description: `${lc.lcNumber} reclassify AP`, currencyCode: lc.currencyCode, exchangeRate: reclassRate, debitTxnMinor: lc.amountMinor, creditTxnMinor: 0n, debitBaseMinor: reclassBaseMinor, creditBaseMinor: 0n, businessUnitId: lc.businessUnitId ?? undefined, partyType: 'supplier', partyId: lc.supplierId },
        { accountCode: NOMINAL_CODES.LC_LIABILITY, description: `${lc.lcNumber} LC liability`, currencyCode: lc.currencyCode, exchangeRate: reclassRate, debitTxnMinor: 0n, creditTxnMinor: lc.amountMinor, debitBaseMinor: 0n, creditBaseMinor: reclassBaseMinor, businessUnitId: lc.businessUnitId ?? undefined, partyType: 'supplier', partyId: lc.supplierId },
      ],
    });
    await tx.update(lettersOfCredit)
      .set({ status: nextState, linkedBillId, baseAmountMinor: reclassBaseMinor, exchangeRate: reclassRate })
      .where(eq(lettersOfCredit.id, lc.id));

    return { lc: { id: lc.id, lcNumber: lc.lcNumber, status: nextState, baseAmountMinor: reclassBaseMinor.toString() } };
  });
}

export async function settleLc(
  db: TallymaticDb,
  input: SettleLcInput & { organizationId: string; lcId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [lc] = await tx.select().from(lettersOfCredit)
      .where(and(eq(lettersOfCredit.id, input.lcId), eq(lettersOfCredit.organizationId, input.organizationId))).for('update');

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

    const baseCcy = (org?.baseCurrency ?? 'PKR').toUpperCase();

    if (bank.currencyCode.toUpperCase() !== baseCcy) {
      throw new DomainError(`LC settlement requires a ${baseCcy} bank account`, 400, 'LC_BASE_BANK_REQUIRED');
    }

    if (lc.status !== 'utilized' && lc.linkedBillId) {
      throw new DomainError('Utilize this LC against its linked supplier bill before bank settlement', 400, 'LC_UTILIZE_REQUIRED');
    }

    const baseDigits = CURRENCY_BY_CODE.get(baseCcy)?.minorDigits ?? 2;
    const foreignDigits = CURRENCY_BY_CODE.get(lc.currencyCode.toUpperCase())?.minorDigits ?? 2;
    const feesMinor = input.bankChargesMajor !== undefined ? toMinor(input.bankChargesMajor, baseDigits) : 0n;
    const calc = computeLcSettlement({
      foreignAmountMinor: lc.amountMinor, bookedBaseMinor: lc.baseAmountMinor, marginDepositMinor: lc.marginDepositMinor,
      settlementRate: input.settlementRate, bankChargesMinor: feesMinor, foreignMinorDigits: foreignDigits, baseMinorDigits: baseDigits,
    });
    const liabilityCode = lc.status === 'utilized' ? NOMINAL_CODES.LC_LIABILITY : NOMINAL_CODES.TRADE_CREDITORS;
    const voucherNo = await nextDocumentNumberTx(tx, input.organizationId, defaults.branchId, 'LC');
    const journal = await postJournalInTx(tx, {
      organizationId: input.organizationId, branchId: defaults.branchId, actorId: input.actorId, voucherType: 'LC', voucherNo,
      entryDate: input.settledDate, reference: lc.lcNumber, memo: input.notes ?? `LC Settlement ${lc.lcNumber} @ ${input.settlementRate}`,
      lines: buildLcSettlementJournalLines({
        lcNumber: lc.lcNumber, settledDate: input.settledDate, supplierId: lc.supplierId, bankCode: bank.code,
        liabilityCode, currencyCode: lc.currencyCode, exchangeRate: lc.exchangeRate, foreignAmountMinor: lc.amountMinor,
        businessUnitId: lc.businessUnitId ?? undefined, bookedBaseMinor: lc.baseAmountMinor, marginDepositMinor: lc.marginDepositMinor, calc,
      }),
    });
    const nextState = transition(lcMachine, lc.status as LcStatus, 'SETTLE', { hasSettlementJournal: true }).to;

    await tx.update(lettersOfCredit).set({
      status: nextState, settledDate: input.settledDate, settlementRate: normalizeExchangeRateString(input.settlementRate),
      settlementBaseMinor: calc.settlementBaseMinor, settlementJournalEntryId: journal.id, bankChargesMinor: lc.bankChargesMinor + feesMinor,
    }).where(eq(lettersOfCredit.id, lc.id));
    await tx.insert(auditLogs).values({
      organizationId: input.organizationId, actorId: input.actorId, eventType: 'settle', entityType: 'letter_of_credit',
      entityId: lc.id, diffJson: { lcNumber: lc.lcNumber, settlementRate: input.settlementRate, netBankOutflow: minorToNumber(calc.netBankOutflowMinor) },
    });

    return {
      lc: {
        id: lc.id, lcNumber: lc.lcNumber, status: nextState,
        settlementBase: minorToNumber(calc.settlementBaseMinor, baseDigits),
        fxGain: minorToNumber(calc.fxGainMinor, baseDigits),
        fxLoss: minorToNumber(calc.fxLossMinor, baseDigits),
        netBankOutflow: minorToNumber(calc.netBankOutflowMinor, baseDigits),
      },
    };
  });
}
