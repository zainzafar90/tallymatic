import { describe, expect, it } from 'vitest';
import { resumeReceiptFields, saveReceiptFields } from './goods-receipt-drafts';
import { goodsDraft, receiptDraftTotal, type GoodsReceipt } from './goods-receipt-rows';
import { buildRowsFromPo } from './supplier-bill-rows';
import type { PurchaseOrderDto } from './purchases.types';

const order: PurchaseOrderDto = {
  id: 'po', poNumber: 'PO-1', supplierId: 's', supplierName: 'Supplier', total: 100.10,
  orderDate: '2026-02-01', expectedDate: null, status: 'partially_fulfilled', currencyCode: 'PKR', exchangeRate: '1',
  lines: [{
    id: 'line', productId: 'p', productName: 'Filter', isStock: true, qtyOrdered: 10, qtyReceived: 6,
    qtyBilled: 4, unitCost: 10.01, unitCostMinor: '1001',
  }],
};

const note: GoodsReceipt = {
  id: 'grn', number: 'GRN-1', date: '2026-02-02', notes: null, status: 'received', allowed: ['BILL'],
  lines: [{
    id: 'grl', orderLineId: 'line', qty: 6, qtyOpen: 2, qtyBilled: 4, openTxnMinor: '2002',
    lotCode: 'L1', serialNumber: null, bills: [],
  }],
};

describe('Purchase Order progress', () => {
  it('keeps unreceived and received quantities separate from direct billing', () => {
    const delivery = goodsDraft(order, { kind: 'receive' });
    const bill = goodsDraft(order, { kind: 'bill', note });

    expect(delivery[0]?.qty).toBe('4');
    expect(receiptDraftTotal(delivery)).toBe(4004n);
    expect(buildRowsFromPo(order)).toEqual([]);
    expect(bill[0]?.qty).toBe('2');
    expect(receiptDraftTotal(bill)).toBe(2002n);
    expect(receiptDraftTotal(bill.map(l => ({ ...l, qty: '1', tax: '10' })))).toBe(1101n);
    expect(receiptDraftTotal(bill.map(l => ({ ...l, qty: '3' })))).toBeNull();
    expect(receiptDraftTotal(delivery.map(l => ({ ...l, serialNumber: 'F-3' })))).toBeNull();
  });

  it('restores drafts only to the original receipt, order lines and quantities', () => {
    const receive = { kind: 'receive' as const };
    const bill = { kind: 'bill' as const, note };
    const common = { date: note.date, notes: 'Keep cool', dueDate: '', reference: '' };
    const goods = { ...common, rows: goodsDraft(order, receive).map(l => ({ ...l, qty: '1', serialNumber: 'S-01' })) };
    const invoice = { ...common, rows: goodsDraft(order, bill).map(l => ({ ...l, qty: '1', tax: '10' })) };
    const savedGoods = saveReceiptFields(order, receive, goods);
    const savedBill = saveReceiptFields(order, bill, invoice);
    const updatedOrder = { ...order, lines: order.lines.map(l => ({ ...l, qtyReceived: 7 })) };
    const updatedReceipt = { ...note, lines: note.lines.map(l => ({ ...l, qtyBilled: 5, qtyOpen: 1 })) };

    expect(resumeReceiptFields(order, receive, savedGoods)).toEqual(goods);
    expect(resumeReceiptFields(order, bill, savedBill)).toEqual(invoice);
    expect(resumeReceiptFields(updatedOrder, receive, savedGoods)).toBeNull();
    expect(resumeReceiptFields(order, { kind: 'bill', note: updatedReceipt }, savedBill)).toBeNull();
    expect(resumeReceiptFields(order, { kind: 'bill', note: { ...note, id: 'other' } }, savedBill)).toBeNull();
    expect(resumeReceiptFields(order, receive, savedBill)).toBeNull();
  });
});
