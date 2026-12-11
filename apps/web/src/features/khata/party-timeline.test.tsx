import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import * as khataQueries from './khata.queries';
import { PartyTimeline } from './party-timeline';

describe('PartyTimeline Latest 50 default', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('requests latest 50 rows by default and renders brought forward when older entries exist', () => {
    const spy = vi.spyOn(khataQueries, 'usePartyTimeline').mockReturnValue({
      data: {
        fromDate: null,
        toDate: null,
        limit: 50,
        totalCount: 120,
        hasMore: true,
        broughtForward: 4500,
        closingBalance: 5500,
        rows: [
          {
            journalId: 'j1',
            date: '2026-12-03',
            docType: 'SI',
            details: 'Sale Invoice',
            voucherNo: 'SI-0001',
            debit: 1000,
            credit: 0,
            balance: 5500,
            balanceMinor: '550000',
          },
        ],
      },
      isError: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof khataQueries.usePartyTimeline>);

    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <PartyTimeline customerId="cust-1" />
      </I18nextProvider>
    );

    expect(spy).toHaveBeenCalledWith('cust-1', { limit: 50 });
    expect(html).toContain('1 of 120');
    expect(html).toContain('Brought forward');
    expect(html).toContain('4,500.00');
    expect(html).toContain('03-12-2026');
    expect(html).toContain('SI-0001');
    expect(html).toContain('Latest 50');
    expect(html).toContain('This Month');
    expect(html).toContain('All Time');
  });

  it('shows empty state when customer has no ledger entries', () => {
    vi.spyOn(khataQueries, 'usePartyTimeline').mockReturnValue({
      data: {
        fromDate: null,
        toDate: null,
        limit: 50,
        totalCount: 0,
        hasMore: false,
        broughtForward: 0,
        closingBalance: 0,
        rows: [],
      },
      isError: false,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof khataQueries.usePartyTimeline>);

    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <PartyTimeline customerId="cust-2" />
      </I18nextProvider>
    );

    expect(html).toContain('No entries yet.');
    expect(html).not.toContain('Brought forward');
  });
});
