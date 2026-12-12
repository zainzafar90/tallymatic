import { and, asc, eq, inArray } from 'drizzle-orm';
import { goodsReceiptMachine } from '@tezaccount/accounting-core';
import {
  auditLogs, businessUnits, fulfillmentNotes, goodsReceiptLines, products, suppliers, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import type { DocumentDraftRef, CreateGoodsReceiptInput } from '@tezaccount/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { consumeDocumentDraftTx, draftFingerprint, draftPostingKey } from '../drafts/document-draft.service.js';
import { resolveEffectiveExchangeRateTx } from '../fx/fx-context.helper.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { requireOpenOrderQuantityTx } from './order-receipt-dates.js';
import { applyOrderChangesTx, lockOrderTx } from './purchase-order-progress.js';
import { createDualClockLotsAndLayersTx } from './purchase-stock.js';
import { prepareSupplierBillLines } from './supplier-bill-helpers.js';

export async function createGoodsReceipt(
  db: TezAccountDb, command: CreateGoodsReceiptInput & { draft?: DocumentDraftRef; organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  const { organizationId, actorId, ...input } = command;

  return withTenantTx(db, organizationId, async tx => {
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId, scope: 'POST:/api/purchases/goods-receipts', idempotencyKey: draftPostingKey(command),
      requestPayload: { ...input, idempotencyKey: undefined, draft: draftFingerprint(command) },
      execute: async () => {
        const draft = await consumeDocumentDraftTx(tx, command, 'goods_receipt');

        if (draft?.kind === 'goods_receipt') {
          const stale = input.lines.some(line => !draft.lines.some(saved =>
            saved.orderLineId === line.orderLineId && saved.expectedReceived === line.expectedReceived));

          if (draft.sourcePoId !== input.sourcePoId || draft.supplierId !== input.supplierId || stale) {
            throw new StateConflictError('Reopen the Goods Receipt Note for its original Purchase Order and quantities');
          }
        }

        const { branchId, mainWarehouseId } = await resolveTenantDefaultsTx(tx, organizationId);
        const [supplier] = await tx.select().from(suppliers)
          .where(and(eq(suppliers.id, input.supplierId), eq(suppliers.status, 'active'))).for('no key update');

        if (!supplier) {
          throw new NotFoundError('Active Supplier not found');
        }

        const order = await lockOrderTx(tx, input.sourcePoId, supplier.id);
        const { po } = order;

        if (input.receiptDate < po.orderDate || (po.branchId && branchId !== po.branchId)) {
          throw new DomainError('Receive goods at the original Branch on or after the Purchase Order date');
        }

        const byId = new Map(order.lines.map(line => [line.id, line]));
        const lines = input.lines.map(line => {
          const source = byId.get(line.orderLineId);

          if (!source || Number(source.qtyReceivedBase) !== line.expectedReceived) {
            throw new StateConflictError('Purchase Order line has changed, refresh before receiving');
          }

          return { ...line, productId: source.productId, unitCostMinor: source.unitCostMinor.toString(), taxRatePct: 0 };
        });
        const productRows = await tx.select().from(products).where(inArray(products.id, lines.map(l => l.productId)))
          .orderBy(asc(products.id)).for('no key update');
        const [unit] = await tx.select().from(businessUnits).where(eq(businessUnits.isDefault, true)).limit(1);

        if (productRows.some(p => p.status !== 'active' || p.productType === 'service')) {
          throw new DomainError('Only active stock Products can be received');
        }

        const fallbackUnitId = unit?.id ?? (await tx.select().from(businessUnits).limit(1))[0]?.id;

        if (!fallbackUnitId) {
          throw new DomainError('No Business Unit configured');
        }

        const changes = lines.map(l => ({ orderLineId: l.orderLineId, received: l.qty, billed: 0 }));

        await requireOpenOrderQuantityTx(tx, order, changes, input.receiptDate);
        await applyOrderChangesTx(tx, order, changes);
        const fx = await resolveEffectiveExchangeRateTx(tx, {
          organizationId, currencyCode: po.currencyCode, explicitRate: po.exchangeRate, asOfDate: input.receiptDate,
        });
        const docNumber = await nextDocumentNumberTx(tx, organizationId, branchId, 'GRN', input.receiptDate);
        const { prepared, journalLines, unitTotalsBase, subtotalMinor } = prepareSupplierBillLines({
          billNumber: docNumber, billDate: input.receiptDate, fx, supplier, lines,
          prodById: new Map(productRows.map(p => [p.id, p])), fallbackUnitId,
        });

        for (const [businessUnitId, amount] of unitTotalsBase) {
          journalLines.push({
            accountCode: NOMINAL_CODES.ACCRUALS, description: `${docNumber} goods received, pending bill`,
            debitBaseMinor: 0n, creditBaseMinor: amount, businessUnitId,
          });
        }

        const [note] = await tx.insert(fulfillmentNotes).values({
          organizationId, branchId, warehouseId: mainWarehouseId, docType: 'GRN', docNumber,
          partyType: 'supplier', partyId: supplier.id, sourceOrderId: po.id, docDate: input.receiptDate,
          status: goodsReceiptMachine.initial, notes: input.notes,
        }).returning();

        if (!note) {
          throw new DomainError('Failed to save Goods Receipt Note', 500);
        }

        const journal = await postJournalInTx(tx, {
          organizationId, branchId, actorId, entryDate: note.docDate, voucherType: 'GRN', voucherNo: docNumber,
          sourceEntityType: 'goods_receipt', sourceEntityId: note.id, reference: po.poNumber,
          memo: `Goods Receipt Note ${docNumber} · ${supplier.businessName}`, lines: journalLines,
        });
        const lotIds = await createDualClockLotsAndLayersTx(tx, {
          organizationId, warehouseId: mainWarehouseId, supplierId: supplier.id, sourceType: 'GRN',
          sourceId: note.id, receivedDate: note.docDate, lines: prepared,
        });
        const inserted = await tx.insert(goodsReceiptLines).values(prepared.map((item, i) => {
          const lotId = lotIds[i];
          const orderLineId = lines[i]?.orderLineId;

          if (!lotId || !orderLineId) {
            throw new StateConflictError('Missing Stock Lot or Purchase Order line');
          }

          return {
            organizationId, receiptId: note.id, orderLineId, lotId, journalEntryId: journal.id, businessUnitId: item.businessUnitId,
            qtyBase: item.qty.toFixed(4), amountMinor: item.lineSub, amountTxnMinor: item.lineSubTxn,
          };
        })).returning({ id: goodsReceiptLines.id, lotId: goodsReceiptLines.lotId, orderLineId: goodsReceiptLines.orderLineId });

        await tx.insert(auditLogs).values({
          organizationId, actorId, eventType: 'post', entityType: 'goods_receipt', entityId: note.id,
          diffJson: { docNumber, poNumber: po.poNumber, subtotalMinor: subtotalMinor.toString() },
        });

        return { id: note.id, number: docNumber, lines: inserted, totalMinor: subtotalMinor.toString() };
      },
    });

    return { receipt: result, replayed };
  });
}
