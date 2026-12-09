import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DashboardCashflowChart } from './dashboard-cashflow-chart';
import { DashboardPnlTrendChart } from './dashboard-pnl-trend-chart';
import { DashboardSalesReturnsChart } from './dashboard-sales-returns-chart';

const BIG = 11215584.5;
const noop = () => undefined;

const charts: Record<string, string> = {
  cashflow: renderToStaticMarkup(
    <DashboardCashflowChart series={[{ month: '2026-01', label: 'Jan', cashIn: BIG, cashOut: 1633121, net: BIG - 1633121 }]} months={6} currencyPrefix="PKR" onChangeMonths={noop} />
  ),
  pnl: renderToStaticMarkup(
    <DashboardPnlTrendChart
      series={[{ month: '2026-01', label: 'Jan', revenue: BIG, costOfSales: 1, operatingExpenses: 1, expenses: 1633121, netProfit: BIG - 1633121 }]}
      currencyPrefix="PKR"
    />
  ),
  salesReturns: renderToStaticMarkup(
    <DashboardSalesReturnsChart series={[{ month: '2026-01', label: 'Jan', grossSales: BIG, returns: 1633121, netSales: BIG - 1633121, invoiceCount: 9, returnCount: 2 }]} currencyPrefix="PKR" onViewInvoices={noop} />
  ),
};

describe('dashboard chart money is never truncated', () => {
  it.each(Object.keys(charts))('%s has no truncate on amount nodes', (name) => {
    const html = charts[name] ?? '';
    const amountNodes = [...html.matchAll(/<p([^>]*)>\s*<bdi[^>]*>PKR[^<]*<\/bdi>/g)];

    expect(amountNodes.length).toBeGreaterThan(0);

    for (const [, attrs] of amountNodes) {
      expect(attrs).not.toMatch(/truncate|text-ellipsis|overflow-hidden/);
    }
  });
});

describe('dashboard aging ring money is never truncated', () => {
  it('keeps the total and balance subtitle wrapping', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('./dashboard-aging-ring.tsx', import.meta.url), 'utf8');
    const moneyLines = source.split('\n').filter((l) => l.includes('font-mono-num') || l.includes('{subtitle}'));

    expect(moneyLines.length).toBeGreaterThan(1);

    for (const line of moneyLines) {
      expect(line).not.toMatch(/truncate|text-ellipsis/);
    }
  });
});
