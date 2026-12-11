import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { LocaleProvider } from '../../app/locale-context';
import { changeAppLocale } from '../../i18n';
import type { PosReceiptDto } from './pos.api';
import { PosCartPanel } from './pos-cart-panel';
import { EMPTY_POS_DRAFT, type PosCheckoutDraft } from './pos-cart-storage';
import { PosPaymentSection } from './pos-payment-section';
import { PosReceiptPreview } from './pos-receipt-preview';

const noop = () => undefined;
const banks = [{ code: '110201', name: 'Cash Drawer' }];

function renderPayment(overrides: {
  draft?: Partial<PosCheckoutDraft>;
  cartTotal?: number;
  isNamedCustomer?: boolean;
  isOffline?: boolean;
  openBalance?: number;
  creditLimit?: number;
}) {
  return renderToStaticMarkup(
    <LocaleProvider>
      <PosPaymentSection
        draft={{ ...EMPTY_POS_DRAFT, ...overrides.draft }}
        activeBankCode="110201"
        bankAccounts={banks}
        cartTotal={overrides.cartTotal ?? 5000}
        isNamedCustomer={overrides.isNamedCustomer ?? true}
        isOffline={overrides.isOffline ?? false}
        openBalance={overrides.openBalance}
        creditLimit={overrides.creditLimit ?? 0}
        overrideCreditLimit={false}
        currencyPrefix="PKR"
        onPatchDraft={noop}
        onOverrideCreditLimitChange={noop}
      />
    </LocaleProvider>
  );
}

const baseReceipt: PosReceiptDto = {
  invoiceId: 'inv-1',
  invoiceNumber: 'SI-MAIN-2627-0009',
  receiptVoucherNo: 'SR-MAIN-2627-0009',
  saleDate: '2026-12-09',
  customerName: 'Bilal Traders',
  paymentMode: 'cash',
  clientOfflineId: 'pos-1',
  subtotal: 5000,
  discount: 0,
  total: 5000,
  tendered: 5000,
  change: 0,
  items: [{ productName: 'OLED Panel', qty: 1, lineTotal: 5000, claimExpiresAt: null }],
};

describe('POS credit UI and receipt preview', () => {
  beforeAll(async () => {
    await changeAppLocale('en');
  });

  it('renders the Cash / Credit toggle on the POS cart even before picking a customer', () => {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <LocaleProvider>
          <PosCartPanel
            layout="workstation"
            cart={[]}
            cartSubtotal={0}
            cartDiscount={0}
            cartTotal={0}
            draft={EMPTY_POS_DRAFT}
            activeBankCode="110201"
            bankAccounts={banks}
            allowPosCreditSales
            isNamedCustomer={false}
            isOffline={false}
            creditLimit={0}
            overrideCreditLimit={false}
            hasPendingRetry={false}
            pendingRetryIsCredit={false}
            isBusy={false}
            onCustomerChange={noop}
            onPatchDraft={noop}
            onOverrideCreditLimitChange={noop}
            onChangeQty={noop}
            onRemoveItem={noop}
            onCartEmptied={noop}
            onCheckout={noop}
          />
        </LocaleProvider>
      </QueryClientProvider>
    );

    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('>Cash<');
    expect(html).toContain('>Credit<');
  });

  it('shows adding-to-account summary and hides Received Via when paid-now is empty on credit', () => {
    const html = renderPayment({ draft: { saleType: 'credit', tendered: '' } });

    expect(html).toContain('Adding to customer account');
    expect(html).not.toContain('Received Via');
  });

  it('prompts to select a named customer when Credit is active on a walk-in cart', () => {
    const html = renderPayment({ draft: { saleType: 'credit', tendered: '' }, isNamedCustomer: false });

    expect(html).toContain('Select a named customer above to post a Credit sale.');
    expect(html).not.toContain('Adding to customer account');
  });

  it('shows Received Via and Till Account when partial amount is entered on credit', () => {
    const html = renderPayment({ draft: { saleType: 'credit', tendered: '1500' }, cartTotal: 5000 });

    expect(html).toContain('Received Via');
    expect(html).toContain('Till / Bank Account');
    expect(html).toContain('3,500');
  });

  it('warns when tendered is invalid, at or above total on credit, or offline credit', () => {
    const invalidHtml = renderPayment({ draft: { saleType: 'credit', tendered: '1,000' }, cartTotal: 5000 });
    const fullHtml = renderPayment({ draft: { saleType: 'credit', tendered: '5000' }, cartTotal: 5000 });
    const offlineHtml = renderPayment({ draft: { saleType: 'credit', tendered: '' }, isOffline: true });

    expect(invalidHtml).toContain('without commas or symbols');
    expect(fullHtml).toContain('switch to Cash instead');
    expect(offlineHtml).toContain('reconnect to post this credit sale');
  });

  it('shows CreditLimitBanner when projected balance exceeds customer limit', () => {
    const html = renderPayment({
      draft: { saleType: 'credit', tendered: '1000' },
      cartTotal: 5000,
      openBalance: 18000,
      creditLimit: 20000,
    });

    expect(html).toContain('22,000');
    expect(html).toContain('20,000');
  });

  it('renders legacy paid receipt without saleType and credit receipts with Paid Now / On Credit', () => {
    const legacyPaid = renderToStaticMarkup(
      <LocaleProvider>
        <PosReceiptPreview orgName="Fontec" receipt={baseReceipt} />
      </LocaleProvider>
    );
    const fullCredit = renderToStaticMarkup(
      <LocaleProvider>
        <PosReceiptPreview
          orgName="Fontec"
          receipt={{ ...baseReceipt, receiptVoucherNo: null, saleType: 'credit', dueDate: '2026-12-24', paid: 0, balanceDue: 5000, tendered: 0 }}
        />
      </LocaleProvider>
    );

    expect(legacyPaid).toContain('Tendered');
    expect(legacyPaid).toContain('Change Due');
    expect(legacyPaid).toContain('SR-MAIN-2627-0009');
    expect(fullCredit).toContain('Paid Now');
    expect(fullCredit).toContain('On Credit');
    expect(fullCredit).toContain('24-12-2026');
    expect(fullCredit).toContain('09-12-2026');
    expect(fullCredit).not.toContain('Change Due');
  });
});
