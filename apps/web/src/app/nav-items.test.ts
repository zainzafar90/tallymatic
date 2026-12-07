import { describe, expect, it } from 'vitest';
import { FALLBACK_SMART_SETTINGS } from '../features/settings/smart-settings.api';
import { buildNavSearch, parseNavSearch } from './nav-params';
import { findMenuKeyForSection, getQuickCreateColumns } from './nav-items';

describe('Typed navigation params and QuickCreate module filtering', () => {
  it('round-trips section and typed params cleanly while dropping empty values', () => {
    const qs = buildNavSearch('record-receipt', {
      customerId: 'cust-123',
      invoiceId: 'inv-456',
      action: undefined,
    });

    expect(qs).toBe('?tab=record-receipt&customerId=cust-123&invoiceId=inv-456');

    const parsed = parseNavSearch(qs);

    expect(parsed.section).toBe('record-receipt');
    expect(parsed.params).toEqual({ customerId: 'cust-123', invoiceId: 'inv-456' });
  });

  it('omits tab param when navigating to default dashboard with no params', () => {
    expect(buildNavSearch('dashboard')).toBe('');
    expect(parseNavSearch('')).toEqual({ section: 'dashboard', params: {} });
  });

  it('places Party Khata cleanly under Sales menu and filters Quick Create by Smart Settings modules', () => {
    expect(findMenuKeyForSection('khata')).toBe('sales');

    const disabledMods = { ...FALLBACK_SMART_SETTINGS.modules, priceLists: false, warranty: false };
    const cols = getQuickCreateColumns(disabledMods);
    const allItems = cols.flatMap((c) => c.items);

    expect(allItems.some((i) => i.section === 'price-lists')).toBe(false);
    expect(allItems.some((i) => i.section === 'warranty')).toBe(false);

    /* Every Quick Create item must open a dedicated creation page or pass an explicit action */
    const dedicatedCreatePages = new Set(['new-invoice', 'record-receipt', 'new-supplier-bill', 'platform']);

    for (const item of allItems) {
      const isCreateFlow = dedicatedCreatePages.has(item.section) || Boolean(item.params?.action);

      expect(isCreateFlow, `${item.label} must launch a creation flow`).toBe(true);
    }
  });
});
