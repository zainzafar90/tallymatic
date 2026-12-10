import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { i18n } from '../../i18n';
import { PosCheckoutFooter } from './pos-checkout-footer';
import { PosShortcutsPopover } from './pos-shortcuts-popover';
import { parsePosSearchQuery } from './use-pos-shortcuts';

describe('parsePosSearchQuery', () => {
  it('parses qty*term multiplier syntax and defaults cleanly to qty 1', () => {
    expect(parsePosSearchQuery('3*1025')).toEqual({ qty: 3, term: '1025' });
    expect(parsePosSearchQuery('12* dany airbuds ')).toEqual({ qty: 12, term: 'dany airbuds' });
    expect(parsePosSearchQuery('1025')).toEqual({ qty: 1, term: '1025' });
    expect(parsePosSearchQuery('0*1025')).toEqual({ qty: 1, term: '0*1025' });
    expect(parsePosSearchQuery('  ')).toEqual({ qty: 1, term: '' });
  });
});

describe('PosCheckoutFooter', () => {
  it('renders clean oversized primary checkout CTA and change due banner without kbd clutter', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <PosCheckoutFooter
          submitLabel="Complete Sale"
          cartTotal={5880}
          changeDue={120}
          currencyPrefix="PKR "
          isOfflineQueue={false}
          isBusy={false}
          disabled={false}
          onCheckout={vi.fn()}
        />
      </I18nextProvider>
    );

    expect(html).toContain('data-pos-checkout-btn="true"');
    expect(html).toContain('bg-emerald-600');
    expect(html).toContain('h-14');
    expect(html).not.toContain('<kbd');
    expect(html).toContain('data-pos-change-due="true"');
    expect(html).toContain('120.00');
  });
});

describe('PosShortcutsPopover', () => {
  it('renders a closed keyboard shortcut trigger button by default', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <PosShortcutsPopover />
      </I18nextProvider>
    );

    expect(html).toContain('data-pos-shortcuts-trigger="true"');
    expect(html).not.toContain('data-pos-shortcuts-popover="true"');
  });
});
