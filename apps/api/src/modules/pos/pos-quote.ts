import { minorToDecimalString, type PosQuote } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import type { PreparedInvoiceLine } from '../sales/invoice-line-builder.js';

export function assertPosQuote(
  accepted: PosQuote | undefined,
  invoice: { priceListId: string | null; totalMinor: bigint },
  lines: PreparedInvoiceLine[],
  legacyTotalMinor?: string
) {
  const matches = !accepted
    ? legacyTotalMinor === undefined || legacyTotalMinor === invoice.totalMinor.toString()
    : accepted.priceListId === invoice.priceListId
    && accepted.totalMinor === invoice.totalMinor.toString()
    && accepted.lines.length === lines.length
    && lines.every((line, idx) => {
      const quote = accepted.lines[idx];

      return quote?.productId === line.productId
        && quote.unitPriceMinor === line.unitPriceMinor.toString()
        && quote.discountMinor === line.discountMinor.toString()
        && quote.lineTotalMinor === line.lineTotalMinor.toString();
    });

  if (!matches) {
    throw new DomainError(
      `Prices changed. Review the current total of ${minorToDecimalString(invoice.totalMinor)} before confirming this sale.`,
      412,
      'POS_QUOTE_CHANGED'
    );
  }
}
