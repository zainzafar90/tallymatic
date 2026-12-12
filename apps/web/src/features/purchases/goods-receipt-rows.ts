import { computeStrictCarryingRelief } from '@tezaccount/accounting-core';
import { mulBps, mulQtyMinor, pctToBps, toMinor } from '@tezaccount/shared';
import type { PurchaseOrderDto } from './purchases.types';

export interface GoodsReceipt {
  id: string;
  number: string;
  date: string;
  notes: string | null;
  status: 'received' | 'voided';
  allowed: ('BILL' | 'VOID')[];
  lines: Array<{
    id: string;
    orderLineId: string;
    qty: number;
    qtyBilled: number;
    qtyOpen: number;
    openTxnMinor?: string;
    lotCode: string;
    serialNumber: string | null;
    bills: Array<{ number: string; qty: number; status: string }>;
  }>;
}

export type GoodsForm = { kind: 'receive' } | { kind: 'bill'; note: GoodsReceipt };

export interface ReceiptDraft {
  source: PurchaseOrderDto['lines'][number];
  received?: GoodsReceipt['lines'][number];
  max: number;
  qty: string;
  lotCode: string;
  serialNumber: string;
  expiry: string;
  warrantyUntil: string;
  tax: string;
}

export function goodsDraft(order: PurchaseOrderDto, form: GoodsForm): ReceiptDraft[] {
  const lines: ReceiptDraft[] = [];
  const blank = { lotCode: '', serialNumber: '', expiry: '', warrantyUntil: '', tax: '0' };

  if (form.kind === 'receive') {
    for (const source of order.lines) {
      const max = Number((source.qtyOrdered - source.qtyReceived).toFixed(4));

      if (source.isStock && max > 0) {
        lines.push({ ...blank, source, max, qty: String(max) });
      }
    }
  } else {
    for (const received of form.note.lines) {
      const source = order.lines.find(l => l.id === received.orderLineId);

      if (source && received.qtyOpen > 0) {
        lines.push({ ...blank, source, received, max: received.qtyOpen, qty: String(received.qtyOpen) });
      }
    }
  }

  return lines;
}

export function receiptDraftTotal(rows: ReceiptDraft[]): bigint | null {
  let total = 0n;

  for (const row of rows) {
    const qty = Number(row.qty);

    if (qty === 0 && !(row.serialNumber.trim() || row.lotCode.trim() || row.expiry || row.warrantyUntil)) {
      continue;
    }

    if (!Number.isFinite(qty) || qty <= 0 || qty > row.max || Number(qty.toFixed(4)) !== qty
      || ((row.serialNumber.trim() || row.received?.serialNumber) && qty !== 1)) {
      return null;
    }

    let amount = mulQtyMinor(qty, BigInt(row.source.unitCostMinor));

    if (row.received) {
      const open = BigInt(row.received.openTxnMinor ?? '0');

      if (open < 1n || (qty < row.max && open === 1n)) {
        return null;
      }

      amount = computeStrictCarryingRelief({
        settledTxnMinor: toMinor(qty, 4), remainingTxnMinor: toMinor(row.max, 4),
        remainingBaseMinor: open, label: 'Goods Receipt Note',
      });
    }

    if (amount <= 0n || !Number.isFinite(Number(row.tax)) || Number(row.tax) < 0 || Number(row.tax) > 100) {
      return null;
    }

    total += amount + mulBps(amount, pctToBps(Number(row.tax)));
  }

  return total;
}
