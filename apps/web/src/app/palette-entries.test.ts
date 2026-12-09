import { describe, expect, it } from 'vitest';
import { i18n } from '../i18n';
import { FALLBACK_SMART_SETTINGS } from '../features/settings/smart-settings.api';
import type { MastersSearchResponse, SearchPartyHit, SearchProductHit } from '../features/masters/masters-search.api';
import { buildMobileBarItems } from './mobile-bottom-nav';
import { buildPaletteEntries, buildSearchEntries } from './palette-entries';

const t = i18n.getFixedT('en', 'nav');

function page<T>(type: MastersSearchResponse<T>['type'], items: T[]): MastersSearchResponse<T> {
  return { type, query: 'a', total: items.length, limit: 5, offset: 0, items };
}

describe('Command palette entries', () => {
  it('drops Go to entries for create pages but keeps the Create entries', () => {
    const entries = buildPaletteEntries(FALLBACK_SMART_SETTINGS.modules, t);
    const goTo = entries.filter((e) => e.badge === 'Go to').map((e) => e.section);

    expect(goTo).not.toContain('new-invoice');
    expect(goTo).not.toContain('record-receipt');
    expect(goTo).not.toContain('new-supplier-bill');
    expect(entries.some((e) => e.badge === 'Create' && e.section === 'new-invoice')).toBe(true);
  });

  it('maps masters search hits to party and product entries', () => {
    const customer: SearchPartyHit = {
      id: 'c1',
      accountNumber: 'C-1',
      businessName: 'Noor Traders',
      phone: '',
      termDays: 0,
      status: 'active',
    };
    const product = { id: 'p1', code: 'P-1', sku: 'SKU-1', name: 'Charger' } as SearchProductHit;
    const entries = buildSearchEntries(
      { customers: page('customers', [customer]), products: page('products', [product]) },
      t
    );

    expect(entries.map((e) => [e.section, e.badge])).toEqual([
      ['sales-customers', 'Customer'],
      ['inventory-products', 'Product'],
    ]);
    expect(entries[0]?.params).toEqual({ customerId: 'c1' });
  });
});

describe('Mobile bottom bar', () => {
  it('is Dashboard, Khata, New, POS, More and swaps POS for Inventory when POS is off', () => {
    const on = buildMobileBarItems({ ...FALLBACK_SMART_SETTINGS.modules, pos: true }, 0).map((i) => i.id);
    const off = buildMobileBarItems({ ...FALLBACK_SMART_SETTINGS.modules, pos: false }, 0).map((i) => i.id);

    expect(on).toEqual(['dashboard', 'khata', 'new', 'pos', 'settings']);
    expect(off).toEqual(['dashboard', 'khata', 'new', 'inventory-products', 'settings']);
  });
});
