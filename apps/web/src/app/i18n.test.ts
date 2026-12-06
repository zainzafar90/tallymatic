import { describe, expect, it } from 'vitest';
import { getDictionary, nextLocaleInCycle } from './i18n';

describe('3-mode tenant locale dictionary', () => {
  it('cycles cleanly between en, roman, and ur', () => {
    expect(nextLocaleInCycle('en')).toBe('roman');
    expect(nextLocaleInCycle('roman')).toBe('ur');
    expect(nextLocaleInCycle('ur')).toBe('en');
  });

  it('sets RTL only for full Urdu mode and provides localized currency prefixes', () => {
    expect(getDictionary('en').isRtl).toBe(false);
    expect(getDictionary('en').currencyPrefix).toBe('PKR');
    expect(getDictionary('roman').isRtl).toBe(false);
    expect(getDictionary('roman').currencyPrefix).toBe('Rs.');
    expect(getDictionary('ur').isRtl).toBe(true);
    expect(getDictionary('ur').currencyPrefix).toBe('روپے');
  });
});
