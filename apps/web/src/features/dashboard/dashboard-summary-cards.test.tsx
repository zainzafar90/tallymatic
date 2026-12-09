import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it } from 'vitest';
import { changeAppLocale } from '../../i18n';
import type { DashboardOverviewResponse } from './dashboard.api';
import { DashboardAttentionRow } from './dashboard-attention-row';
import { DashboardSummaryCards } from './dashboard-summary-cards';

const kpis = {
  cashInHand: 84500,
  receivablesOpen: 1790889,
  payablesOpenBills: 412300,
  todaySalesCount: 18,
  todaySalesAmount: 46200,
  overdueCustomersCount: 3,
  openClaimsCount: 2,
  pendingApprovalsCount: 0,
} as DashboardOverviewResponse['kpis'];
const noop = () => undefined;

describe('dashboard summary cards', () => {
  afterAll(async () => {
    await changeAppLocale('en');
  });

  it('shows the four cards with figures and the All Branches label', async () => {
    await changeAppLocale('en');

    const html = renderToStaticMarkup(<DashboardSummaryCards kpis={kpis} currencyPrefix="PKR" onOpen={noop} />);

    for (const text of ['To Receive', 'To Pay', 'Cash in Hand', "Today&#x27;s Sales", 'PKR 1,790,889.00', 'PKR 84,500.00', '18 sales', 'All Branches']) {
      expect(html).toContain(text);
    }
  });

  it('shows Hidden for your role instead of zero for masked figures', async () => {
    await changeAppLocale('en');

    const html = renderToStaticMarkup(
      <DashboardSummaryCards kpis={{ ...kpis, payablesOpenBills: null, cashInHand: null }} currencyPrefix="PKR" onOpen={noop} />
    );

    expect(html.match(/Hidden for your role/g)).toHaveLength(2);
    expect(html).not.toContain('PKR 0.00');
  });

  it('hides receivable and payable cards when a branch is selected', async () => {
    await changeAppLocale('en');

    const html = renderToStaticMarkup(<DashboardSummaryCards kpis={kpis} currencyPrefix="PKR" branchScoped onOpen={noop} />);

    expect(html).toContain('Cash in Hand');
    expect(html).not.toContain('To Receive');
    expect(html).not.toContain('To Pay');
    expect(html).not.toContain('All Branches');

    const attention = renderToStaticMarkup(
      <DashboardAttentionRow kpis={{ ...kpis, openClaimsCount: null, pendingApprovalsCount: null }} offlineCount={0} onOpen={noop} />
    );

    expect(attention).not.toContain('claims due');
  });

  it('renders Roman Urdu card labels', async () => {
    await changeAppLocale('roman');

    const html = renderToStaticMarkup(<DashboardSummaryCards kpis={kpis} currencyPrefix="Rs." onOpen={noop} />);

    expect(html).toContain('Wasooli Baqi');
  });

  it('lists only attention items that have a count', async () => {
    await changeAppLocale('en');

    const html = renderToStaticMarkup(<DashboardAttentionRow kpis={kpis} offlineCount={1} onOpen={noop} />);

    expect(html).toContain('3 overdue customers');
    expect(html).toContain('2 claims due');
    expect(html).toContain('1 offline sale');
    expect(html).not.toContain('approval');
  });
});
