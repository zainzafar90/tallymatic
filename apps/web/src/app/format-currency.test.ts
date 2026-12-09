import { describe, expect, it } from 'vitest';
import { i18n } from '../i18n';
import { formatCurrency, formatDisplayCurrency, stripBidiControls } from './format-currency';
import { buildWhatsAppShareUrl } from './whatsapp-share';

const BIDI = /[\u2066-\u2069]/;

describe('formatCurrency plain text', () => {
  it('never emits bidi controls, even for RTL prefixes', () => {
    expect(formatCurrency(-1250.5, 'روپے')).toBe('روپے -1,250.50');
    expect(formatCurrency(-1250.5, 'روپے')).not.toMatch(BIDI);
  });

  it('keeps Latin prefixes byte-identical', () => {
    expect(formatCurrency(-1250.5, 'Rs.')).toBe('Rs. -1,250.50');
    expect(formatCurrency(1250.5, 'PKR')).toBe('PKR 1,250.50');
    expect(formatCurrency(1250.5, '')).toBe('1,250.50');
  });
});

describe('formatDisplayCurrency on-screen isolation', () => {
  it('isolates the signed number after an RTL prefix', () => {
    expect(formatDisplayCurrency(-1250.5, 'روپے')).toBe('روپے \u2066-1,250.50\u2069');
  });

  it('matches plain text for Latin prefixes', () => {
    expect(formatDisplayCurrency(-1250.5, 'Rs.')).toBe(formatCurrency(-1250.5, 'Rs.'));
    expect(formatDisplayCurrency(1250.5, '')).toBe('1,250.50');
  });
});

describe('Roman Urdu share text', () => {
  const tSales = i18n.getFixedT('ur-Latn', 'sales');
  const summary = tSales('statement.shareSummary', { name: 'علی', account: 'C-001', balance: formatCurrency(-1250.5, 'روپے') });

  it('builds clipboard summaries without bidi controls', () => {
    expect(summary).toContain('-1,250.50');
    expect(summary).not.toMatch(BIDI);
    expect(stripBidiControls(`x \u2066-1\u2069 \u200F`)).toBe('x -1 ');
  });

  it('builds WhatsApp links without encoded bidi controls', () => {
    const url = buildWhatsAppShareUrl('03001234567', `${summary} ${formatDisplayCurrency(-5, 'روپے')}`);

    expect(decodeURIComponent(url)).not.toMatch(BIDI);
    expect(url).not.toMatch(/%E2%81%A[6-9]/i);
  });
});
