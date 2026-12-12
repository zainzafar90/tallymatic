import { describe, expect, it } from 'vitest';
import { chequeAmount, chequeDate, defaultFormat, parseFormatFile, validLayout } from './cheque-layout';

describe('PKR cheque layout', () => {
  it('keeps paisa and full rupees exact beyond the safe integer range', () => {
    expect(chequeAmount('1', true)).toEqual({ amount: '**0.01**', words: 'Zero Rupees and One Paisa Only' });
    expect(chequeAmount('100', false)).toEqual({ amount: '1.00', words: 'One Rupee Only' });
    expect(chequeAmount('1234567', false)).toEqual({
      amount: '12,345.67', words: 'Twelve Thousand Three Hundred Forty Five Rupees and Sixty Seven Paise Only',
    });
    expect(chequeAmount('9007199254740993', false).amount).toBe('90,071,992,547,409.93');
    expect(() => chequeAmount('0', true)).toThrow();
    expect(() => chequeAmount('-1', true)).toThrow();
  });

  it('imports only layout fields, rejecting malformed or unusable formats', () => {
    const layout = { ...defaultFormat, name: 'Office' };

    expect(parseFormatFile(JSON.stringify({ ...layout, cheque: 'private', scan: 'private' }))).toEqual(layout);
    expect(parseFormatFile(JSON.stringify({ ...layout, width: 145 }))).toBeNull();
    expect(parseFormatFile(JSON.stringify(defaultFormat))).toBeNull();
    expect(parseFormatFile('{')).toBeNull();
  });

  it('formats the exact cheque date without timezone conversions', () => {
    expect(chequeDate('2026-01-02', 'boxed')).toBe('02012026');
    expect(chequeDate('2026-01-02', 'slash')).toBe('02/01/2026');
    expect(chequeDate('2026-01-02', 'dash')).toBe('02-01-2026');
  });

  it('rejects fields outside the physical leaf or invalid calibrations', () => {
    const { fields } = defaultFormat;

    expect(validLayout(defaultFormat)).toBe(true);
    expect(validLayout({ ...defaultFormat, fields: { ...fields, payee: { ...fields.payee, enabled: false } } })).toBe(false);
    expect(validLayout({ ...defaultFormat, pitch: 7 })).toBe(false);
    expect(validLayout({ ...defaultFormat, width: 150 })).toBe(false);
    expect(validLayout({ ...defaultFormat, height: Number.NaN })).toBe(false);
    expect(validLayout({ ...defaultFormat, offsetY: -20 })).toBe(false);
  });
});
