import { CURRENCY_BY_CODE, minorToDecimalString, type BillDraft, type GoodsReceiptDraft, type DocumentDraftPayload } from '@tezaccount/shared';
import { goodsDraft, type GoodsForm, type ReceiptDraft } from './goods-receipt-rows';
import type { PurchaseOrderDto } from './purchases.types';

interface FormValues {
  date: string;
  notes: string;
  dueDate: string;
  reference: string;
  rows: ReceiptDraft[];
}

export function saveReceiptFields(order: PurchaseOrderDto, form: GoodsForm, values: FormValues): GoodsReceiptDraft | BillDraft {
  const source = { sourcePoId: order.id, supplierId: order.supplierId };
  const { date, notes, dueDate, reference, rows } = values;

  if (form.kind === 'receive') {
    return {
      ...source, kind: 'goods_receipt', date, notes,
      lines: rows.map(({ source: line, qty, lotCode, serialNumber, expiry, warrantyUntil }) => ({
        orderLineId: line.id, expectedReceived: line.qtyReceived, qty, lotCode, serialNumber, expiry, warrantyUntil,
      })),
    };
  }

  const digits = CURRENCY_BY_CODE.get(order.currencyCode)?.minorDigits ?? 2;

  return {
    ...source, kind: 'bill', hdr: { billDate: date, notes, dueDate, reference },
    receipt: {
      id: form.note.id,
      lines: rows.flatMap(row => row.received ? [{ id: row.received.id, expectedBilled: row.received.qtyBilled }] : []),
    },
    fxFields: { currencyCode: order.currencyCode, exchangeRate: order.exchangeRate, shipmentRef: '' },
    prodRows: rows.map(({ source: line, qty, tax, received }) => ({
      key: received?.id ?? line.id, productId: line.productId, qty, taxRatePct: tax, lotCode: '', warrantyDays: '',
      unitCost: minorToDecimalString(BigInt(line.unitCostMinor), digits),
    })),
    expRows: [], settlement: 'later', pay: { amount: '', bank: '', mode: 'cash' },
  };
}

export function resumeReceiptFields(order: PurchaseOrderDto, form: GoodsForm, saved: DocumentDraftPayload): FormValues | null {
  if ((saved.kind !== 'goods_receipt' && saved.kind !== 'bill') || saved.sourcePoId !== order.id || saved.supplierId !== order.supplierId) {
    return null;
  }

  const rows = goodsDraft(order, form);

  if (form.kind === 'receive' && saved.kind === 'goods_receipt' && rows.length === saved.lines.length) {
    for (const row of rows) {
      const line = saved.lines.find(l => l.orderLineId === row.source.id && l.expectedReceived === row.source.qtyReceived);

      if (!line) {
        return null;
      }

      Object.assign(row, { qty: line.qty, lotCode: line.lotCode, serialNumber: line.serialNumber, expiry: line.expiry, warrantyUntil: line.warrantyUntil });
    }

    return { rows, date: saved.date, notes: saved.notes, dueDate: '', reference: '' };
  }

  if (form.kind === 'bill' && saved.kind === 'bill' && form.note.id === saved.receipt?.id && rows.length === saved.receipt.lines.length) {
    for (const row of rows) {
      const line = saved.prodRows.find(l => l.key === row.received?.id && l.productId === row.source.productId);
      const expected = saved.receipt.lines.find(l => l.id === row.received?.id);

      if (!line || !expected || expected.expectedBilled !== row.received?.qtyBilled) {
        return null;
      }

      row.qty = line.qty;
      row.tax = line.taxRatePct;
    }

    return { rows, date: saved.hdr.billDate, notes: saved.hdr.notes, dueDate: saved.hdr.dueDate, reference: saved.hdr.reference };
  }

  return null;
}
