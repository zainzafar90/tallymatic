import { goodsReceiptMachine, transition, type GoodsReceiptStatus } from '@tezaccount/accounting-core';
import { type purchaseBillAllocations, type TezAccountTx } from '@tezaccount/db';
import { minorStringToBigInt, toMinor, type CreateSupplierBillInput } from '@tezaccount/shared';
import { DomainError, StateConflictError } from '../../infra/errors.js';
import { computeStrictCarryingRelief, type ResolvedDocumentFx } from '../fx/fx-context.helper.js';
import { lockReceiptTx, receiptFacts, receiptLinesTx } from './goods-receipt.query.js';
import { reservedOrderQuantitiesTx } from './order-receipt-dates.js';
import { applyOrderChangesTx, directOrderAllocations, lockOrderTx } from './purchase-order-progress.js';

type Allocation = Omit<typeof purchaseBillAllocations.$inferInsert, 'billId' | 'organizationId'>;

export async function prepareOrderBillTx(
  tx: TezAccountTx, input: CreateSupplierBillInput, branchId: string, fx: ResolvedDocumentFx
) {
  const allocations: Allocation[] = [];

  if (input.sourceReceiptId && !input.sourcePoId) {
    throw new DomainError('A Goods Receipt Note must be billed against its original Purchase Order');
  }

  if (!input.sourcePoId) {
    return { allocations, lines: input.lines };
  }

  const order = await lockOrderTx(tx, input.sourcePoId, input.supplierId);

  if (input.billDate < order.po.orderDate) {
    throw new DomainError('Bill date cannot precede the Purchase Order date');
  }

  if (!input.sourceReceiptId) {
    const products = new Set(input.lines.map(line => line.productId));
    const ids = order.lines.filter(line => products.has(line.productId)).map(line => line.id);
    const reserved = await reservedOrderQuantitiesTx(tx, order, ids, input.billDate);
    const changes = directOrderAllocations(order, input.lines, input.allowOverbilling, reserved);

    await applyOrderChangesTx(tx, order, changes, input.allowOverbilling ? 'override' : 'post');

    for (const change of changes) {
      allocations.push({ orderLineId: change.orderLineId, qtyBase: change.billed.toFixed(4) });
    }

    return { allocations, lines: input.lines };
  }

  const receipt = await lockReceiptTx(tx, input.sourceReceiptId, order.po.id, input.supplierId);
  const rows = await receiptLinesTx(tx, [receipt.id]);

  transition(goodsReceiptMachine, receipt.status as GoodsReceiptStatus, 'BILL', receiptFacts(rows));

  if (input.allowOverbilling || input.billDate < receipt.docDate || branchId !== receipt.branchId
    || order.po.currencyCode !== fx.currencyCode || order.po.exchangeRate !== fx.rateStr) {
    throw new DomainError('Use the original Branch, currency and exchange rate on or after the Goods Receipt Note date');
  }

  const available = new Map(rows.map(row => [row.line.id, row]));
  const ordered = new Map(order.lines.map(l => [l.id, l]));
  const lines = input.lines.map(item => {
    const row = item.receiptLineId && available.get(item.receiptLineId);

    if (!row || row.qtyBilled !== item.expectedBilled || item.qty > row.qtyOpen
      || row.bills.some(b => b.voidDate && b.voidDate > input.billDate)) {
      throw new StateConflictError('The selected receipt line is unavailable for this quantity or date');
    }

    available.delete(row.line.id);
    const { lot, line } = row;
    const source = ordered.get(line.orderLineId);

    if (!source || source.productId !== item.productId || lot.productId !== item.productId
      || (item.businessUnitId && item.businessUnitId !== line.businessUnitId)
      || (item.unitCostMinor !== undefined && minorStringToBigInt(item.unitCostMinor) !== source.unitCostMinor)
      || (item.unitCostMajor !== undefined && toMinor(item.unitCostMajor, fx.foreignDigits) !== source.unitCostMinor)
      || (item.serialNumber && item.serialNumber !== lot.serialNumber) || (lot.serialNumber && item.qty !== 1)
      || (item.lotCode && item.lotCode !== lot.lotCode) || item.mfgDate || item.shelfExpiryDate
      || item.supplierWarrantyUntil || item.supplierWarrantyDays !== undefined) {
      throw new StateConflictError('The bill must match the received Product, Business Unit, Stock Lot and cost');
    }

    const allocate = (amount: bigint) => computeStrictCarryingRelief({
      settledTxnMinor: toMinor(item.qty, 4), remainingTxnMinor: toMinor(row.qtyOpen, 4),
      remainingBaseMinor: amount, label: 'Goods Receipt Note',
    });
    const amountMinor = allocate(row.openMinor);
    const amountTxnMinor = allocate(row.openTxnMinor);

    allocations.push({
      orderLineId: source.id, receiptLineId: line.id, qtyBase: item.qty.toFixed(4), amountMinor, amountTxnMinor,
    });

    return {
      ...item, businessUnitId: line.businessUnitId, unitCostMinor: source.unitCostMinor.toString(),
      serialNumber: lot.serialNumber ?? undefined, receipt: { amountMinor, amountTxnMinor },
    };
  });

  await applyOrderChangesTx(tx, order, allocations.map(a => ({
    orderLineId: a.orderLineId, received: 0, billed: Number(a.qtyBase),
  })));

  return { allocations, lines };
}
