import { calculateDocumentLine } from '@tezaccount/accounting-core';
import { mulBps, pctToBps, toMinor } from '@tezaccount/shared';
import type { BillExpRow, BillProdRow } from './supplier-bill-lines-section';

const MONEY_PATTERN = /^\d+(\.\d+)?$/;

function safeMinor(raw: string, digits: number): bigint {
  const trimmed = raw.trim();

  return MONEY_PATTERN.test(trimmed) ? toMinor(trimmed, digits) : 0n;
}

export function billProductsTotalMinor(rows: readonly BillProdRow[], digits = 2): bigint {
  return rows.reduce((sum, row) => {
    const qty = Number(row.qty);
    const unitPriceMinor = safeMinor(row.unitCost, digits);

    if (!row.productId || !(qty > 0) || unitPriceMinor <= 0n) {
      return sum;
    }

    const line = calculateDocumentLine({
      qty,
      unitPriceMinor,
      itemDiscountBps: 0,
      customerDiscountBps: 0,
      taxRateBps: pctToBps(Number(row.taxRatePct) || 0),
    });

    return sum + line.netTotalMinor;
  }, 0n);
}

export function billExpensesTotalMinor(rows: readonly BillExpRow[], digits = 2): bigint {
  return rows.reduce((sum, row) => {
    const amountMinor = safeMinor(row.amount, digits);

    if (!row.accountCode || amountMinor <= 0n) {
      return sum;
    }

    return sum + amountMinor + mulBps(amountMinor, pctToBps(Number(row.taxRatePct) || 0));
  }, 0n);
}
