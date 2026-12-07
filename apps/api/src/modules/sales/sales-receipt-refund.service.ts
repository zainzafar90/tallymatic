import { and, eq } from 'drizzle-orm';
import type { JournalLineInput } from '@tallymatic/accounting-core';
import {
  accounts,
  auditLogs,
  customers,
  interUnitClearingEntries,
  salesReceipts,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { toMinor, type RefundSalesReceiptInput } from '@tallymatic/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';
import { consumeRefundProvenanceTx } from './sales-receipt-refund-provenance.helper.js';

export async function refundSalesReceipt(
  db: TallymaticDb,
  input: RefundSalesReceiptInput & { organizationId: string; receiptId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId,
      scope: 'refund_sales_receipt',
      idempotencyKey: input.idempotencyKey,
      requestPayload: {
        receiptId: input.receiptId,
        refundDate: input.refundDate,
        amountMajor: input.amountMajor,
        bankAccountCode: input.bankAccountCode ?? null,
        reason: input.reason,
      },
      statusCode: 201,
      execute: async () => {
        const [rcpMeta] = await tx
          .select({ customerId: salesReceipts.customerId })
          .from(salesReceipts)
          .where(and(eq(salesReceipts.id, input.receiptId), eq(salesReceipts.organizationId, input.organizationId)))
          .limit(1);

        if (!rcpMeta) {
          throw new NotFoundError('Sales receipt not found');
        }

        /* Lock customer BEFORE locking receipt rows to prevent cross-receipt deadlocks */
        await tx
          .select({ id: customers.id })
          .from(customers)
          .where(and(eq(customers.id, rcpMeta.customerId), eq(customers.organizationId, input.organizationId)))
          .for('no key update');
        const [rcp] = await tx
          .select()
          .from(salesReceipts)
          .where(and(eq(salesReceipts.id, input.receiptId), eq(salesReceipts.organizationId, input.organizationId)))
          .for('update');

        if (!rcp) {
          throw new NotFoundError('Sales receipt not found');
        }

        if (rcp.status === 'voided') {
          throw new StateConflictError('Cannot refund a voided receipt');
        }

        if (input.refundDate < rcp.receiptDate) {
          throw new DomainError(
            `Refund date (${input.refundDate}) cannot precede original receipt date (${rcp.receiptDate})`,
            400,
            'REFUND_DATE_BEFORE_RECEIPT'
          );
        }

        const refundMinor = toMinor(input.amountMajor);
        const [asOfBalMap, currentBalMap] = await Promise.all([
          queryPartyBalancesAsOfTx(tx, input.organizationId, 'customer', input.refundDate),
          queryPartyBalancesAsOfTx(tx, input.organizationId, 'customer'),
        ]);
        const asOfNet = asOfBalMap.get(rcp.customerId) ?? 0n;
        const currNet = currentBalMap.get(rcp.customerId) ?? 0n;
        const asOfCredit = asOfNet < 0n ? -asOfNet : 0n;
        const currCredit = currNet < 0n ? -currNet : 0n;
        const availableCredit = asOfCredit < currCredit ? asOfCredit : currCredit;

        if (refundMinor <= 0n || refundMinor > availableCredit) {
          throw new DomainError('Refund exceeds available customer credit balance', 400, 'INSUFFICIENT_CUSTOMER_CREDIT');
        }

        const bankCode = input.bankAccountCode ?? NOMINAL_CODES.CASH_ON_HAND;
        const [bank] = await tx
          .select()
          .from(accounts)
          .where(and(eq(accounts.organizationId, input.organizationId), eq(accounts.code, bankCode)))
          .limit(1);

        if (!bank || !bank.isBankOrCash || bank.status !== 'active' || !bank.allowPaymentReceipt) {
          throw new DomainError(`Account ${bankCode} is not an active payment bank/cash account`, 400, 'INVALID_BANK_NOMINAL');
        }

        const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
        const branchId = rcp.branchId ?? defaults.branchId;
        const voucherNo = await nextDocumentNumberTx(tx, input.organizationId, branchId, 'RSR', input.refundDate);
        const provenance = await consumeRefundProvenanceTx(tx, {
          organizationId: input.organizationId,
          customerId: rcp.customerId,
          targetReceipt: rcp,
          refundDate: input.refundDate,
          refundMinor,
          voucherNo,
          actorId: input.actorId,
        });
        const settledIso = `${input.refundDate}T00:00:00.000Z`;
        const journalLines: JournalLineInput[] = [];
        const unitClearings: Array<{ unitId: string; amountMinor: bigint }> = [];
        let totalUnitRefundMinor = 0n;

        for (const [unitId, amt] of provenance.unitDebitMap.entries()) {
          if (amt > 0n) {
            totalUnitRefundMinor += amt;
            unitClearings.push({ unitId, amountMinor: amt });
            journalLines.push(
              {
                accountCode: NOMINAL_CODES.DEBTORS, description: `${voucherNo} customer credit refund`,
                debitBaseMinor: amt, creditBaseMinor: 0n, businessUnitId: unitId,
                partyType: 'customer', partyId: rcp.customerId, cashSettledAt: settledIso,
              },
              {
                accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING, description: `${voucherNo} shared till refund clearing`,
                debitBaseMinor: 0n, creditBaseMinor: amt, businessUnitId: unitId,
                partyType: 'customer', partyId: rcp.customerId, cashSettledAt: settledIso,
              }
            );
          }
        }

        if (totalUnitRefundMinor > 0n) {
          journalLines.push({
            accountCode: NOMINAL_CODES.INTER_UNIT_CLEARING, description: `${voucherNo} shared till refund offset`,
            debitBaseMinor: totalUnitRefundMinor, creditBaseMinor: 0n,
            partyType: 'customer', partyId: rcp.customerId, cashSettledAt: settledIso,
          });
        }

        if (provenance.unassignedDebitMinor > 0n) {
          journalLines.push({
            accountCode: NOMINAL_CODES.DEBTORS,
            description: `${voucherNo} customer credit refund`,
            debitBaseMinor: provenance.unassignedDebitMinor,
            creditBaseMinor: 0n,
            partyType: 'customer',
            partyId: rcp.customerId,
            cashSettledAt: settledIso,
          });
        }

        journalLines.push({
          accountCode: bank.code,
          description: `${voucherNo} refund payout`,
          debitBaseMinor: 0n,
          creditBaseMinor: refundMinor,
          partyType: 'customer',
          partyId: rcp.customerId,
          cashSettledAt: settledIso,
        });

        const journal = await postJournalInTx(tx, {
          organizationId: input.organizationId, branchId, actorId: input.actorId, voucherType: 'RSR',
          voucherNo, entryDate: input.refundDate, reference: rcp.voucherNo,
          sourceEntityType: 'sales_receipt', sourceEntityId: rcp.id,
          memo: `Customer receipt refund ${voucherNo} (${rcp.voucherNo}): ${input.reason}`,
          lines: journalLines,
        });

        for (const clr of unitClearings) {
          await tx.insert(interUnitClearingEntries).values({
            organizationId: input.organizationId, entryDate: input.refundDate, reason: 'receipt_refund_clearing',
            fromUnitId: clr.unitId, toUnitId: null, amountMinor: clr.amountMinor,
            sourceEntityType: 'sales_receipt_refund', sourceEntityId: rcp.id,
            journalEntryId: journal.id, notes: `${voucherNo} (${rcp.voucherNo})`,
          });
        }

        await tx.insert(auditLogs).values({
          organizationId: input.organizationId,
          actorId: input.actorId,
          eventType: 'refund',
          entityType: 'sales_receipt',
          entityId: rcp.id,
          diffJson: { voucherNo, refundMinor: refundMinor.toString(), reason: input.reason },
        });

        return { voucherNo, journalId: journal.id, refundedMinor: refundMinor.toString() };
      },
    });

    return { ...result, replayed };
  });
}
