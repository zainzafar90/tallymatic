import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it } from 'vitest';
import { changeAppLocale } from '../../i18n';
import { ProfitLossPanel } from './profit-loss-panel';

const profitAndLoss = { revenue: 5000, costOfSales: 1250.5, grossProfit: 3749.5, operatingExpenses: 0, netProfit: 3749.5, lines: [] };

describe('ProfitLossPanel negative expenses', () => {
  afterAll(async () => {
    await changeAppLocale('en');
  });

  it('keeps the minus inside the isolated Urdu number', async () => {
    await changeAppLocale('ur');

    const html = renderToStaticMarkup(<ProfitLossPanel basis="accrual" profitAndLoss={profitAndLoss} />);

    expect(html).toContain('روپے \u2066-1,250.50\u2069');
    expect(html).toContain('روپے \u20660.00\u2069');
    expect(html).not.toMatch(/-روپے/);
  });

  it('formats English expenses with the sign after the prefix', async () => {
    await changeAppLocale('en');

    const html = renderToStaticMarkup(<ProfitLossPanel basis="accrual" profitAndLoss={profitAndLoss} />);

    expect(html).toContain('PKR -1,250.50');
    expect(html).not.toContain('-PKR');
  });
});
