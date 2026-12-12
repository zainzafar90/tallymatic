import { formatMinor, minorStringToBigInt } from './money.js';

interface StatementItem {
  productCode: string;
  productName: string;
  serialNumber?: string | null;
  qty: number;
  lineTotal: number;
  lineTotalMinor: string;
}

export interface ReturnTarget {
  invoiceId: string;
  lineId: string;
}

export type StatementLineItemDto = StatementItem & (
  | { kind: 'invoice'; returnTarget?: ReturnTarget; unitPrice: number; unitPriceMinor: string; discountMinor: string; taxMinor: string }
  | { kind: 'credit'; unitPrice: number; unitPriceMinor: string; taxMinor: string }
  | { kind: 'claim'; resolution: 'invoice_credit'; sourceInvoiceId: string; sourceInvoiceNumber: string; sourceLineNo: number }
);

const defaultLabels = {
  discount: 'discount',
  tax: 'tax',
  invoiceCredit: 'Invoice credit',
  quantity: 'Qty',
  net: 'Net',
};

function amount(minor: string | bigint): string {
  return formatMinor(minorStringToBigInt(minor), '').trim();
}

export function formatStatementLine(item: StatementLineItemDto, labels = defaultLabels): string {
  const total = amount(item.lineTotalMinor);

  if (item.kind === 'claim') {
    return `${labels.invoiceCredit} · ${item.sourceInvoiceNumber} #${item.sourceLineNo} · ${labels.quantity} ${item.qty} · ${total}`;
  }

  const tax = minorStringToBigInt(item.taxMinor);
  const taxText = tax === 0n ? '' : ` + ${amount(tax)} ${labels.tax}`;

  if (item.kind === 'credit') {
    /* Partial returns allocate the posted net proportionally. */
    const net = minorStringToBigInt(item.lineTotalMinor) - tax;
    const breakdown = tax === 0n ? total : `${amount(net)}${taxText} = ${total}`;

    return `${labels.quantity} ${item.qty} · ${labels.net} ${breakdown}`;
  }

  const discount = minorStringToBigInt(item.discountMinor);
  const discountText = discount === 0n ? '' : ` - ${amount(discount)} ${labels.discount}`;

  return `${item.qty} × ${amount(item.unitPriceMinor)}${discountText}${taxText} = ${total}`;
}
