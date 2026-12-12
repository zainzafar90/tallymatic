import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { changeAppLocale } from '../../i18n';
import { buildDocShareUrl } from './doc-share-message';
import { InvoiceHeaderCard } from './invoice-header-card';
import { InvoiceLineContextView } from './sales-lines/invoice-line-context';
import { SalesLinesEditor } from './sales-lines/sales-lines-editor';
import { createEmptySalesLine } from './sales-lines/sales-line-draft.reducer';
import { SettlementToggle } from './settlement-toggle';

const noop = () => undefined;
const renderHeader = (moreOpen: boolean) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <InvoiceHeaderCard {...headerProps} moreOpen={moreOpen} />
    </QueryClientProvider>
  );

const headerProps = {
  salespeople: [], activeCustomerId: '', invoiceDate: '2026-12-09', dueDate: '', salespersonId: '', priceListId: '', notes: '',
  currencyPrefix: 'Rs.', moreOpen: false, onToggleMore: noop, onChangeCustomer: noop, onChangeDate: noop,
  onChangeDueDate: noop, onChangeSalesperson: noop, onChangePriceList: noop, onChangeNotes: noop,
};

describe('invoice form parts', () => {
  beforeAll(async () => {
    await changeAppLocale('en');
  });

  it('marks only the chosen settlement as checked', () => {
    const html = renderToStaticMarkup(
      <SettlementToggle value="later" nowLabel="Cash" laterLabel="Credit" ariaLabel="Payment" onChange={noop} />
    );

    expect(html).toMatch(/aria-checked="false"[^>]*>Cash</);
    expect(html).toMatch(/aria-checked="true"[^>]*>Credit</);
  });

  it('keeps one Notes field and reserves Reference for machine links', () => {
    expect(renderHeader(false)).not.toContain('Invoice Notes');
    expect(renderHeader(true)).toContain('Invoice Notes');
    expect(renderHeader(true)).not.toContain('Ref / Order #');
  });

  it('shows last rate and stock per location on a line', () => {
    const html = renderToStaticMarkup(
      <InvoiceLineContextView
        onUseLastRate={noop}
        context={{
          productId: 'p', customerId: 'c', lastRate: { unitPrice: 7500, baseUomCode: 'pcs', invoiceNumber: 'SI-1', invoiceDate: '2026-12-01' },
          stockByLocation: [{ warehouseId: 'a', name: 'Main', qty: 12 }, { warehouseId: 'b', name: 'Shop 2', qty: 4 }],
        }}
      />
    );

    expect(html).toContain('Last rate 7,500.00');
    expect(html).toContain('Main 12 · Shop 2 4');
  });

  it('builds a prefilled wa.me link and never sends by itself', () => {
    const url = buildDocShareUrl({ heading: 'Invoice SI-1', partyName: 'Adil', total: 'PKR 100.00', phone: '0300-1234567' });

    expect(url.startsWith('https://wa.me/923001234567?text=')).toBe(true);
    expect(decodeURIComponent(url)).toContain('Invoice SI-1\nAdil\nPKR 100.00');
  });

  it('hides the Tax % and Disc % columns unless enabled', () => {
    const render = (showTax: boolean, showDiscount: boolean) =>
      renderToStaticMarkup(
        <QueryClientProvider client={new QueryClient()}>
          <SalesLinesEditor
            kind="invoice" lines={[createEmptySalesLine('a')]} selectedProducts={new Map()} currencyPrefix="Rs."
            showTax={showTax} showDiscount={showDiscount}
            onAddLine={noop} onSelectProduct={noop} onUpdateLine={noop} onRemoveLine={noop}
          />
        </QueryClientProvider>
      );

    expect(render(false, false)).not.toContain('Tax %');
    expect(render(false, false)).not.toContain('Disc %');
    expect(render(true, true)).toContain('Tax %');
    expect(render(true, true)).toContain('Disc %');
  });
});
