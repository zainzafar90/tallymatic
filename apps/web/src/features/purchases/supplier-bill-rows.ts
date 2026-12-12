import { convertTxnToBaseMinor } from '@tezaccount/accounting-core';
import { CURRENCY_BY_CODE, minorToDecimalString, minorToNumber, normalizeExchangeRateString, toMinor } from '@tezaccount/shared';
import { formatDisplayCurrency } from '../../app/format-currency';
import type { PurchaseOrderDto, PurchasesOverviewDto } from './purchases.types';
import type { BillProdRow } from './supplier-bill-lines-section';

export function hasPurchaseTaxId(org?: { ntn?: string | null; stn?: string | null } | null) {
  return Boolean(org?.ntn?.trim() || org?.stn?.trim());
}

export function emptyBillProdRow(key: string): BillProdRow {
  return { key, productId: '', qty: '1', unitCost: '', taxRatePct: '0', lotCode: '', warrantyDays: '90', shelfExpiryDate: '' };
}

export function canBillOrderDirectly(po: PurchaseOrderDto) {
  return (po.status === 'approved' || po.status === 'partially_fulfilled')
    && po.lines.every(l => l.qtyReceived === l.qtyBilled)
    && po.lines.some(l => l.qtyOrdered > l.qtyReceived);
}

export function formatPurchaseAmount(amount: number, currency: string, prefix: string) {
  const digits = CURRENCY_BY_CODE.get(currency)?.minorDigits ?? 2;

  return formatDisplayCurrency(amount, currency === 'PKR' ? prefix : currency, digits);
}

export function buildRowsFromPo(po: PurchaseOrderDto): BillProdRow[] {
  const digits = CURRENCY_BY_CODE.get(po.currencyCode)?.minorDigits ?? 2;
  const src = po.lines.filter(l => l.qtyOrdered > l.qtyReceived && l.qtyReceived === l.qtyBilled);

  return src.map((l, idx) => ({
    key: `po-${po.id}-${idx}`,
    productId: l.productId,
    qty: String(Number((l.qtyOrdered - l.qtyReceived).toFixed(4))),
    unitCost: digits ? minorToDecimalString(BigInt(l.unitCostMinor), digits) : l.unitCostMinor,
    taxRatePct: '0',
    lotCode: '',
    warrantyDays: '90',
    shelfExpiryDate: '',
  }));
}

export function previewForeignBaseAmount(totalTxnMinor: bigint, currencyCode: string, exchangeRate: string): number | null {
  if (currencyCode === 'PKR' || totalTxnMinor <= 0n || !exchangeRate.trim()) {
    return null;
  }

  try {
    const digits = CURRENCY_BY_CODE.get(currencyCode)?.minorDigits ?? 2;
    const rateStr = normalizeExchangeRateString(exchangeRate.trim());

    return minorToNumber(convertTxnToBaseMinor(totalTxnMinor, rateStr, digits, 2));
  } catch {
    return null;
  }
}

export function previewForeignMajorBase(amountMajor: string, currencyCode: string, exchangeRate: string): number | null {
  if (currencyCode === 'PKR' || !amountMajor.trim() || !exchangeRate.trim()) {
    return null;
  }

  try {
    const digits = CURRENCY_BY_CODE.get(currencyCode)?.minorDigits ?? 2;

    return previewForeignBaseAmount(toMinor(amountMajor.trim(), digits), currencyCode, exchangeRate);
  } catch {
    return null;
  }
}

export function resolveSupplierPaymentDefaults(
  data: PurchasesOverviewDto,
  supplierId: string,
  fxEnabled: boolean
): { currencyCode: string; amount: string; preferBank: boolean } {
  const chosen = data.suppliers.find((s) => s.id === supplierId);
  const openBills = data.bills.filter((b) => b.supplierId === supplierId && b.balanceDue > 0 && b.status !== 'voided');
  const foreignCcys = [...new Set(openBills.map((b) => b.currencyCode ?? 'PKR').filter((c) => c !== 'PKR'))];

  if (fxEnabled && foreignCcys.length === 1 && openBills.every((b) => (b.currencyCode ?? 'PKR') === foreignCcys[0])) {
    const ccy = foreignCcys[0] ?? 'PKR';
    const digits = CURRENCY_BY_CODE.get(ccy)?.minorDigits ?? 2;
    const sumTxn = openBills.reduce((acc, b) => acc + (b.balanceDueTxn ?? b.balanceDue), 0);

    return { currencyCode: ccy, amount: sumTxn > 0 ? String(Number(sumTxn.toFixed(digits))) : '', preferBank: true };
  }

  return { currencyCode: 'PKR', amount: chosen && chosen.balanceDue > 0 ? String(chosen.balanceDue) : '', preferBank: false };
}
