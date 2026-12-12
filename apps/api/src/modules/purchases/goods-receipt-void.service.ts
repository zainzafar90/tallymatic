import { and, eq } from 'drizzle-orm';
import { goodsReceiptMachine, transition, type GoodsReceiptStatus } from '@tezaccount/accounting-core';
import {
  auditLogs, fulfillmentNotes, inventoryCostLayers, stockLots, suppliers, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import type { VoidDocumentInput } from '@tezaccount/shared';
import { NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { requireRestoredStockTx } from '../inventory/stock-restoration.js';
import { reverseSubledgerJournalTx } from '../ledger/subledger-reversal.helper.js';
import { lockReceiptTx, receiptFacts, receiptLinesTx } from './goods-receipt.query.js';
import { applyOrderChangesTx, lockOrderTx } from './purchase-order-progress.js';

export async function voidGoodsReceipt(
  db: TezAccountDb, command: VoidDocumentInput & { organizationId: string; receiptId: string; actorId?: string; idempotencyKey?: string }
) {
  const { organizationId, actorId, idempotencyKey, ...input } = command;

  return withTenantTx(db, organizationId, async tx => {
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId, scope: 'void_goods_receipt', idempotencyKey, requestPayload: input, statusCode: 200,
      execute: async () => {
        const voidDate = input.voidDate ?? todayIsoDate();
        const [meta] = await tx.select().from(fulfillmentNotes)
          .where(and(eq(fulfillmentNotes.id, input.receiptId), eq(fulfillmentNotes.docType, 'GRN')));

        if (!meta?.sourceOrderId) {
          throw new NotFoundError('Goods Receipt Note not found');
        }

        await tx.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.id, meta.partyId)).for('no key update');
        const order = await lockOrderTx(tx, meta.sourceOrderId, meta.partyId);
        const note = await lockReceiptTx(tx, meta.id, order.po.id, meta.partyId);
        const rows = await receiptLinesTx(tx, [note.id], true);
        const next = transition(goodsReceiptMachine, note.status as GoodsReceiptStatus, 'VOID', receiptFacts(rows));
        const journalEntryId = rows[0]?.line.journalEntryId;

        if (!journalEntryId || rows.some(r => r.line.journalEntryId !== journalEntryId || r.bills.some(b => !b.voidDate || b.voidDate > voidDate))) {
          throw new StateConflictError('Check the receipt and linked Supplier Bill reversal dates');
        }

        await requireRestoredStockTx(tx, rows.map(row => row.layer.id), voidDate);
        const reversal = await reverseSubledgerJournalTx(tx, {
          organizationId, actorId, journalEntryId, reversalDate: voidDate, reason: input.reason,
        });

        for (const row of rows) {
          await tx.update(inventoryCostLayers).set({ qtyRemainingBase: '0', remainingCostMinor: 0n })
            .where(eq(inventoryCostLayers.id, row.layer.id));
          await tx.update(stockLots).set({ qtyRemainingBase: '0' }).where(eq(stockLots.id, row.lot.id));
        }

        await applyOrderChangesTx(tx, order, rows.map(r => ({
          orderLineId: r.line.orderLineId, received: -Number(r.line.qtyBase), billed: 0,
        })), 'reverse');
        const updated = await tx.update(fulfillmentNotes).set({ status: next.to })
          .where(and(eq(fulfillmentNotes.id, note.id), eq(fulfillmentNotes.status, next.from))).returning({ id: fulfillmentNotes.id });

        if (updated.length !== 1) {
          throw new StateConflictError('Goods Receipt Note changed');
        }

        await tx.insert(auditLogs).values({
          organizationId, actorId, eventType: 'void', entityType: 'goods_receipt', entityId: note.id,
          diffJson: { number: note.docNumber, reason: input.reason, reversalVoucherNo: reversal?.voucherNo },
        });

        return { receiptId: note.id, reversalVoucherNo: reversal?.voucherNo };
      },
    });

    return { ...result, replayed };
  });
}
