import { CURRENCY_BY_CODE, formatMinor, minorStringToBigInt } from '@tezaccount/shared';

export function shopifyOrderValue(order: { currencyCode: string; totalMinor: string }, minorLabel: string) {
  const { currencyCode, totalMinor } = order;
  const digits = CURRENCY_BY_CODE.get(currencyCode)?.minorDigits;
  const value = minorStringToBigInt(totalMinor);

  if (digits === undefined) {
    return [currencyCode, totalMinor, minorLabel].join(' ');
  }

  if (digits === 0) {
    return currencyCode + ' ' + value.toLocaleString('en-US');
  }

  return formatMinor(value, currencyCode, digits);
}
