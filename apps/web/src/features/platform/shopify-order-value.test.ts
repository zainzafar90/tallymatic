import { describe, expect, it } from 'vitest';
import { shopifyOrderValue } from './shopify-order-value';

describe('Shopify Sales Order amounts', () => {
  it.each([
    ['PKR', '9007199254740993', 'PKR 90,071,992,547,409.93'],
    ['JPY', '99999999999999999999', 'JPY 99,999,999,999,999,999,999'],
    ['KWD', '15', 'KWD 0.015'],
    ['ZZZ', '207', 'ZZZ 207 minor units'],
  ])('keeps exact %s amounts in their stored currency', (currencyCode, totalMinor, expected) => {
    expect(shopifyOrderValue({ currencyCode, totalMinor }, 'minor units')).toBe(expected);
  });
});
