import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { changeAppLocale } from '../../../i18n';
import { InvoicePriceWarnings } from './invoice-price-warnings';

describe('Sales Invoice price guidance', () => {
  beforeAll(async () => {
    await changeAppLocale('en');
  });

  it('shows the permitted price to a restricted operator without disclosing a purchase cost signal', () => {
    const html = renderToStaticMarkup(
      <InvoicePriceWarnings line={{ requiredUnitPriceMinor: '123456', belowPurchaseCost: true }} canViewCost={false} />
    );

    expect(html).toContain('Your account requires a rate of 1,234.56.');
    expect(html).not.toContain('purchase cost');
  });

  it('requires both an authorized preview and a cost-visible session', () => {
    const line = { belowPurchaseCost: true };

    expect(renderToStaticMarkup(<InvoicePriceWarnings line={line} canViewCost={false} />)).toBe('');
    expect(renderToStaticMarkup(<InvoicePriceWarnings canViewCost />)).toBe('');
    expect(renderToStaticMarkup(<InvoicePriceWarnings line={line} canViewCost />)).toContain('below purchase cost');
  });
});
